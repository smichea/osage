<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Do generated visual levels save time and memory in a moving scene?

30 December 2026 · Open experiment following D-1296 · Baseline `5e24be8d`

**First task.** Trace one generated level all the way from a converted GLB
to a submitted draw on the outward and return legs of a camera move.
Until that succeeds, timings cannot establish the effect of this feature.
Keep generation opt-in while collecting the following evidence.
The [open-source survey](open-source-candidates-2026-12-30.md) proposes
independent image, texture and GPU timing controls.

## What we know

The [offline study](offline-mesh-selection.md#measured-results-on-30-december-2026)
measured seven textured primitives. It counts the triangles that would be
drawn if each chosen level were used once. Both rows include fallbacks.

| Limits in local metres, mask disagreement and linear RGB RMSE | Triangles from 47,758 | Extra GLB buffer bytes | Preparation, cold → cached |
|---|---:|---:|---:|
| 0.001, 1%, 0.05 | 42,956 | 256,328 | 87.87 → 2.64 s |
| 0.010, 3%, 0.12 | 13,984 | 194,528 | 89.39 → 2.01 s |

The source stays in the file. The automatic choice saves just 202 more
triangles than the best meshoptimizer control per primitive at either
setting. Those 202 come from factory façade 117:0 and cost 70,088 bytes
for Crater's additional buffers. Test that trade first. Include façade
116:0 as a source fallback. The seven cases informed the choice of
targets, so reserve other route assets for independent evaluation.

Re-ranking the saved trials on 30 December gives the following controls.
For each primitive, discard rejected candidates, restrict the methods
as shown, then minimise `(triangles, added_bytes, upper_m)` in that order.
Count the original triangles and zero extra bytes on fallback. Reproduce
from the seven `result.trials` arrays in each [benchmark](../tools/object-convert/mesh_bench.py)
run. The byte counts exclude container padding and metadata.

| Eligible reducers | 1 mm triangles | Extra bytes | 10 mm triangles | Extra bytes |
|---|---:|---:|---:|---:|
| C · All three families | 42,956 | 256,328 | 13,984 | 194,528 |
| D · Both meshoptimizer controls | 43,158 | 186,240 | 14,186 | 124,440 |
| E · Osage and both meshoptimizer controls | 43,158 | 186,240 | 14,186 | 124,440 |

D and E have identical totals but choose different lists for the tyre and
rock at 10 mm. On the rock both add 35,616 bytes for 2,968 triangles.
Osage's list gives a 2.293 mm upper bound and 0.370% mask disagreement.
The best meshoptimizer list at that count gives 2.926 mm and 0.713%.
Keep the image and distance columns even when the totals match.

Comparing C with E isolates the extra façade on this set. Include one
copy and many placements of that same façade to test whether shared
storage changes the result. Inspect the GPU ranges to confirm sharing.

The CPU images sample fourteen views without normal maps, reflections or
motion. The [object viewer](../design/08-object-format.md#choosing-a-visible-mesh-for-a-perspective-view)
can keep all levels resident. The [previous full-frame experiment](28-spatial-batches.md)
found that a different grouping could slow the opaque pass. Measure
actual draws, frame time and residency separately.

## 1. Prove which geometry reaches the GPU

- [ ] Use the [converter](../tools/object-convert/README.md#checking-and-preparing-static-visual-meshes)
  on a static drawable without authored levels. Save its source and
  prepared GLBs, tool and input hashes, limits, material bindings and
  full JSON report. Reproduce the [development set](offline-mesh-selection.md#reproduce)
  with local assets. Preserve existing authored levels in every control.
- [ ] Read the binary accessors through [ObjectProfile](../crates/osage-objects/src/profile.rs).
  Check index bounds and recompute the two-sided deviation of the emitted
  surfaces. Verify that the decoded primary geometry, transforms, collision
  and acoustic bindings agree with the source. Exercise the missing-level
  and rejected-assembly paths.
- [ ] Trace asset revision, node, primitive, placement, view, physical
  viewport, projected error, selected mesh and submitted index range for
  each frame. Start with the [native object path](../worlds/ville-paris/src/object.rs)
  and [shared selector](../crates/osage-objects/src/visual_detail.rs).
  Include two placements of one asset at different distances. Require a
  real low draw, a return to the primary and a fallback with no missing
  draw. Track shadow and reflection views separately.
- [ ] Check that cooking and paging preserve the alternatives and their
  `maxDeviationM` on the chosen route. If a link is missing, implement
  the reusable binding in shared loading or rendering code and repeat
  this check. A viewer-only trace cannot qualify the streamed route.

## 2. Compare the same trip

Start with the [S6 crossing in both directions](../design/11-roadmap-review.md#first-comparison).
Keep a near walker, camera turn, ground contact and the changed object on
return. Use the complete Grenelle–Bir-Hakeim–Passy route for acceptance.
The [S6 attester](../knowledge/oracles/paris-s6-evidence.md) checks route
evidence. The new draw and memory trace must be collected separately.

| Run | Change | Question |
|---|---|---|
| A | Original assets and current policy | What is the cost today? |
| B | Load the generated file, force the primary for generated pairs | How much does carrying the extra data cost? |
| C | Same file as B, enable normal projected selection | How much does switching save? |
| D | Offer only the best valid meshoptimizer result per primitive, same targets and limits | Does running all three families improve on the strongest single family? |
| E | Keep the Osage and meshoptimizer options, exclude Crater simplification while retaining its diagnostics | Does the extra vertex buffer pay for itself? |

The forced-primary control, per-family export and joined trace are work
to implement. The converter already supports `--mesh-check` and
`--auto-lod`. It has no family filter for D or E. Compare A–C for the net
effect, B–C for drawing, C–D for the value of selection and C–E for Crater.
Keep the 1 mm and 10 mm campaigns separate. Include a repeated A–A control
to estimate noise. Freeze limits before looking at held-out assets.

Use the same committed binary, machine, power mode, driver, route, input
ticks, camera history, lighting, texture levels, internal and output sizes
and settings within a comparison. Hash each manifest and record the
permitted visual substitutions. Fix dynamic resolution for attribution.
Repeat with ordinary adaptation for the final verdict. Alternate run
order, start with five paired runs in each order and publish each pair,
the median paired difference and range. Separate cold loads from warm
replays and rendering from offline preparation. Report native and browser
results independently.

## 3. Record the costs and failure cases

| Evidence | Record per run |
|---|---|
| Work | Visible placements, levels offered and used, switches, fallbacks, indices submitted, draw calls, uploads and bytes per pass. Include placements that never switch. |
| Timing | CPU selection and submission, GPU timestamps for opaque and other passes where available, whole-frame p50/p95/p99, worst gap, over-budget share, warm-up, first useful frame and input to visible response. |
| Memory | File and transfer bytes, decoded pages, unique vertex and index slices, staging, allocator capacity, device allocated and reserved peaks, process RSS and retained bytes after ten loops. |
| Image and motion | Matched frames before, during and after a switch. Inspect fences, façade edges, normal-mapped and glossy surfaces, contact shadows, alpha coverage, new holes, shimmer and ghost duration. Include a slow threshold crossing and repeated reversals. |
| Behaviour | Accepted inputs, tick and camera digests, contacts, support surface, acoustic owner, interaction on return and visible refinement deadlines. |

Reuse [native paging counters](../worlds/ville-paris/src/paging/live.rs)
and the [visibility controls](../knowledge/algorithms/district-camera-visibility.md).
Correlate delayed GPU results by submission ID. A completion interval
includes queueing. Record unsupported timestamps or allocation counters
as unavailable. Count shared allocations once on unified memory. Measure
input response in a presented run and identify whether the endpoint was
submission, presentation feedback or a visible pixel. Keep capture and
readback overhead out of the timing runs.

## 4. Decide per tier

Start with T2 and T3. Then check T1 and T4 on relevant hardware. Use the
[city targets](../design/07-city-scale-quality.md#targets-and-evidence).

| Tier | Output | Frame p95 | Resident streamable content |
|---|---|---:|---:|
| T1 | 1280 × 720 | 33.3 ms | 512 MiB |
| T2 | 1920 × 1080 | 16.7 ms | 768 MiB |
| T3 | 2560 × 1440 | 16.7 ms | 1.5 GiB |
| T4 | 2560 × 1440 | 33.3 ms | 2 GiB |

Require p99 within 1.5 times the tier budget, content within 5% of the
post-warm-up footprint after ten loops and at least 99% of ordinary-link
visible refinements on time. Reject changed gameplay, lost inputs, broken
support, blank frames or a visible transition defect. Agree image and
input tolerances on the control before scoring alternatives. Keep the
[Kart timedemo](../knowledge/oracles/render-bench.md) as a regression
control. Its mean-time verdict cannot establish S6 p95 or input latency.

Record one verdict per tier and client under `bench/out/mesh-scene/`
with manifests, per-frame traces, paired results and matched images.
Publish the summary and missing measurements in a new dated study.
Recommend a default only for a repeatable gain beyond A–A variability
that also meets the gates. Where C loses to D on memory for negligible
time savings, test a per-asset byte limit or [shared vertex prefixes](36-vertex-prefixes.md)
on compatible index lists. Crater's new vertex samples need separate
storage. Keep the source or authored level when the comparison is
inconclusive.
