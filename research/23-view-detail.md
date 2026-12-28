<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# 23 — Drawing resident levels under a triangle ceiling

## Comparison plan, 28 December 2026

A shared allocation may serve one nearby instance, several distant
ones and another camera. Uploading one vertex range and several
compatible index lists makes them independently selectable. The
[D-1274 trial](22-indexed-draws.md) saved bytes on nested geometry.
Grouping the same fourteen trees alone saved under 1% at the paired
median in the isolated native pass. The opaque pass and application
response remain separate questions.

### Alternatives

- [Funkhouser and Séquin, 1993](https://gfx.cs.princeton.edu/gfx/pubs/Funkhouser_1993_ADA/index.php)
  select object representations and rendering algorithms within a time
  estimate. Triangle counts are available here. Their cost in time
  varies with materials, visibility, overdraw and the rest of the frame.
- [ROAM](https://www2.cs.sfu.ca/~haoz/teaching/cmpt464/references/97_Duchaineau_ROAM.pdf)
  uses priority queues for splits and merges of terrain triangles.
  Our choices concern independent placements with discrete, potentially
  unequal increments. Assets with coupled seams must offer groups.
- [Godot mesh LOD](https://docs.godotengine.org/en/stable/tutorials/3d/mesh_lod.html)
  uses a pixel threshold per viewport. [meshoptimizer](https://meshoptimizer.org/#simplification)
  supplies a simplification deviation convertible to object units.
  [Cesium](https://cesium.com/learn/cesiumjs/ref-doc/Cesium3DTileset.html#memoryAdjustedScreenSpaceError)
  adjusts a tile error threshold to the memory available. [Three.js](https://threejs.org/docs/pages/LOD.html)
  provides a transition band around a change of distance.
- Osage's [bounded mesh selector](../knowledge/algorithms/projected-mesh-error.md)
  uses per-placement projection and hysteresis. It has no aggregate
  triangle ceiling. The [static web allocator](../knowledge/algorithms/detail-budget.md)
  minimises the worst excess above a pixel under bytes, dimensions and
  triangles. This is the strongest local budget baseline. It assigns a
  single level to all placements with one resource ID. Giving each
  placement a separate ID and ignoring bytes is also a valid control
  when several levels are already resident. Compare that independent
  allocation with the new planner as well as the shared choice.
- [Indexed levels](../knowledge/algorithms/indexed-levels.md) already
  admit a fixed set of ranges under a storage limit. Its triangle
  argument prices every requested range once. A render pass must count
  only selected ranges and multiply by the actual placements.

### Proposed change and oracle

Give the native renderer a reusable set of choices per source and a
scratch queue per view. Reuse shared draws across moving cameras.
Initialise all visible placements at their cheapest level. Keep only the
next useful refinement of each placement in the queue. Prefer greater
projected error. Resolve ties deterministically. Keep a previous finer
choice inside a band only after serving requests above the target.
Return one selection per input, or report that all minima cannot fit.
No change to the authoritative object, seed, clock, interaction, or
collision and sound representations is permitted.

Minimise the maximum of the pixel target and the selected errors.
Check exhaustive small instances including shared resources, unequal
costs, dominated alternatives, empty inputs, impossible floors and
near-plane views. Check order, previous choices and camera isolation.
A second placement using a resident range must still pay for its
triangles. Compare with the fixed shared choice at equal triangle caps
and with independent per-placement selection at equal error targets.
Target a strict reduction in worst projected error for mixed distances
at a fixed cap. Check exact parity when only one level is available.

Use the same S6 camera matrices, original geometry, depth, shading and
placements across controls. Compare full geometry, shared and independent
choices, and measured GPU pixels at 1080p and 1440p. Change internal
resolution separately from geometry. Record colour and coverage errors
against full detail, CPU cost, submitted triangles, extra index storage,
and time through device completion. Distinguish the effect of offscreen
culling from that of simplification. Report an asset's estimated error
as a proxy unless a bound is proved. In particular leaf coverage and
colour require image comparisons. Keep a fallback at full detail.
No frame-rate claim follows from a single pass or one adapter.

### Camera and draw control before implementation

Osage's [native detail view](../crates/osage-objects/src/visual_detail.rs)
bounds magnification with a world box, near depth and a perspective
focal length. The [web projection](../crates/osage-procedural/web/surface-view.mjs)
also checks the viewport, orthographic cameras and parent shear.
[Bevy's frustum](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_camera/src/primitives.rs)
tests individual boxes against half spaces. A custom instance pass
has one entity for many boxes, and a recorded matrix may already
include local placement and a shifted projection. Use the actual
[WebGPU clip volume](https://www.w3.org/TR/webgpu/#coordinate-systems)
and viewport. Retain the identity and order of all possible contributors.

Test each clip plane against support of the local box. Keep a margin
for single-precision matrix products. For a surviving box with positive
minimum clip w, bound the two screen derivatives by the largest
singular value of their numerators at the eight corners, divided by
minimum w. Here the numerator for x is the spatial x row minus
normalised x times the w row, scaled by half the viewport width.
Use height for y. Positive-w perspective division maps a convex
combination into another convex combination with weights proportional
to w. The matrix norm is convex in the two normalised coordinates,
so corner maxima suffice. Keep boxes crossing the eye plane at
unbounded demand. The estimate bounds displacement in real arithmetic
on the given box and matrix. It does not bound visibility or shading.

Check displaced pairs under shear, nonuniform scaling, orthographic
and shifted perspective views. Verify equal full-detail images before
and after per-instance culling. Compare each planned draw sequence
with one draw per placement, including the vertex-slice fallback.
Merge adjacent equal ranges only within a caller-declared group with
one material and instance layout. Preserve order and instance offsets.

### Geometry control before the S6 run

The crossing has one shared model. Reuse its
[island canopy reduction](../knowledge/algorithms/paris-canopy-coverage.md).
It keeps the 1,795 trunk triangles and draws a 6,500-face subset in
source order. Its held-out coverage was better than the first 5,000
face attempt. The original costs 20,143 triangles. Check its ordered
subset property and material runs. Use the existing
[bidirectional surface bound](../tools/object-convert/README.md#visual-lod-deviation)
with a 1 cm gap for the level error. No dependence on measured test
pixels enters the choice.

For the comparison reserve enough for all fourteen reduced placements
plus up to two or seven full replacements even if all are visible.
Use these two illustrative ceilings at all resolutions, independently
of hardware detection. The shared baseline upgrades only when every
visible placement fits. The independent baseline obeys the pixel target
without a ceiling. Compare at a one-pixel target with no retention first.
Report coverage disagreement against the original separately from colour
differences over the union of foreground pixels. The isolated shader
has a strictly positive foreground colour and a black clear colour.

## Result on 28 December 2026

The [implementation](../knowledge/algorithms/resident-detail.md)
compiles a list of undominated alternatives once per source. A binary
heap holds at most one pending increment per placement. The exhaustive
test compared the achieved maximum, clipped at the target, with every
feasible selection on 5,184 small inputs. Two placements of a panel
also exchanged fine and coarse draws between cameras while sampling
the panel once.

### Cost and visible differences

The S6 export has 14 placements of one model. Its full draw addresses
18,415 vertices and 20,143 triangles. Adding 19,500 local u32 indices
raised logical buffer storage from 904,656 to 982,656 bytes. The two
directions of the surface comparison gave a combined interval of
0.18154 to 0.18767 metres. The selector used the upper endpoint rounded
outwards to f32, 0.18766257166862488. The retained triangles include
the entire trunk. Missing leaf coverage can be visible even when the
nearest remaining surface is close.

The camera and model matrices came from the same export as in
[D-1274](22-indexed-draws.md). Of 58 stations, 42 had visible trees.
The box test admitted 331 of 812 placements. Full-detail culling saved
59.24% of submitted triangles and preserved every RGBA pixel across
all 174 station and size pairs. For each of five other selections the
grouped draw, individual draws and source-relative binding agreed at
every pixel. The shader, lighting and clear colour were fixed.

At 1080p the full image covered 1,297,387 pixel samples across the
route. The following totals count each station once. Changed pixels
include both colour and coverage. XOR counts only samples covered in
exactly one image. Mean absolute RGB is in byte codes per channel over
the union of covered samples. The worst projected error uses the
geometric bound, independently of pixel comparisons.

| Selection | Cap per view | Triangles | Draws | Worst px | Changed | XOR | Mean absolute RGB |
|---|---:|---:|---:|---:|---:|---:|---:|
| All full | 282,002 | 16,356,116 | 58 | 0 | 0 | 0 | 0 |
| Visible full | 282,002 | 6,667,333 | 42 | 0 | 0 | 0 | 0 |
| One shared choice | 118,286 | 2,629,005 | 42 | 125.29 | 336,833 | 107,780 | 3.761 |
| Per placement | 118,286 | 4,225,236 | 104 | 19.16 | 91,649 | 33,005 | 1.078 |
| One shared choice | 186,501 | 4,839,171 | 42 | 30.65 | 92,713 | 30,911 | 1.055 |
| Per placement | 186,501 | 5,807,824 | 64 | 10.21 | 10,667 | 4,883 | 0.141 |
| One pixel, no pressure | 282,002 | 6,667,333 | 42 | 0 | 0 | 0 | 0 |

Under the smaller cap the per-placement choice reduced the worst
projected error at 32 stations and tied at the other 26. The larger
cap gave 10 improvements and 48 ties. The counts held at all sizes.
At 1080p coverage disagreement fell by 69.38% and 84.20% respectively
from the shared choice. These comparisons use equal ceilings. The
per-placement plans spend more of the available triangles, make more
draws and generally take longer than the shared choice. Compared with
visible full geometry they save 36.63% and 12.89% of triangles.

| Height | Shared 118,286 XOR | Per placement XOR | Shared 186,501 XOR | Per placement XOR | One pixel XOR |
|---:|---:|---:|---:|---:|---:|
| 720 | 48,025 | 14,681 | 13,847 | 2,078 | 112 |
| 1080 | 107,780 | 33,005 | 30,911 | 4,883 | 0 |
| 1440 | 191,449 | 58,437 | 54,885 | 8,580 | 0 |

With spare capacity the one-pixel control simplified eight placements
at 720p, saving 109,144 triangles. It changed 257 pixel samples, with
a maximum channel difference of 68. At the two larger sizes this
control retained every visible triangle. The two-level input leaves
little scope for a gradual quality change.

As an independent check, run [budgetDetail](../crates/osage-procedural/web/detail-budget.mjs)
with one zero-padded ID per visible placement in input order. Assign
the two options relative byte costs of 1 and 2, disable byte pressure
and set their errors to the projected deviation and zero respectively.
The keys matched all 2,979 placement decisions across 522 plans.
Using one shared ID matched the triangle counts and maximum errors
of all 348 capped shared controls. The native implementation provides
the same allocation for these independent choices with reusable
storage and a direct path to the tracked pass.

### Elapsed time

One integrated Intel Iris Xe, Vulkan, base vertex supported. Timed
work included CPU selection, transform upload, command encoding,
submission, rendering and waiting for device completion. The validation
readbacks ran before timing. Each of seven rounds rotated the seven
cases through the order at each station. Each row represents 406 warm
measurements, including the empty views. Times are milliseconds with
nearest-rank quantiles. The paired column is the median of ratios at
matching station and round relative to visible full geometry.

| Height | Selection | p50 | p95 | p99 | Max | Paired |
|---:|---|---:|---:|---:|---:|---:|
| 720 | All full | 1.722 | 3.627 | 7.150 | 10.584 | 1.502 |
| 720 | Visible full | 1.173 | 3.462 | 6.538 | 10.674 | 1.000 |
| 720 | Shared 118,286 | 0.964 | 3.458 | 6.247 | 9.999 | 0.816 |
| 720 | Per placement 118,286 | 1.097 | 1.589 | 6.206 | 9.741 | 0.905 |
| 720 | Shared 186,501 | 1.110 | 2.031 | 6.277 | 9.221 | 0.969 |
| 720 | Per placement 186,501 | 1.195 | 4.494 | 6.426 | 9.011 | 0.983 |
| 720 | One pixel | 1.176 | 5.124 | 6.718 | 10.114 | 0.994 |
| 1080 | All full | 1.920 | 3.038 | 7.443 | 10.745 | 1.364 |
| 1080 | Visible full | 1.485 | 4.206 | 7.102 | 9.229 | 1.000 |
| 1080 | Shared 118,286 | 1.112 | 2.900 | 6.676 | 10.400 | 0.802 |
| 1080 | Per placement 118,286 | 1.290 | 4.283 | 7.107 | 10.935 | 0.886 |
| 1080 | Shared 186,501 | 1.314 | 3.848 | 6.966 | 9.519 | 0.949 |
| 1080 | Per placement 186,501 | 1.428 | 5.885 | 7.280 | 9.409 | 0.965 |
| 1080 | One pixel | 1.446 | 4.039 | 6.969 | 8.177 | 0.980 |
| 1440 | All full | 2.012 | 6.156 | 7.967 | 8.367 | 1.326 |
| 1440 | Visible full | 1.629 | 5.150 | 8.284 | 11.604 | 1.000 |
| 1440 | Shared 118,286 | 1.236 | 4.080 | 6.742 | 8.316 | 0.782 |
| 1440 | Per placement 118,286 | 1.412 | 2.276 | 5.905 | 10.284 | 0.869 |
| 1440 | Shared 186,501 | 1.415 | 3.034 | 7.129 | 10.740 | 0.950 |
| 1440 | Per placement 186,501 | 1.541 | 5.489 | 7.668 | 10.458 | 0.973 |
| 1440 | One pixel | 1.532 | 3.196 | 7.236 | 8.297 | 0.981 |

At 1080p CPU preparation alone took 5.68 / 10.44 microseconds at
p50 / p95 for visible full and 8.54 / 14.87 for the smaller per-view
cap. The paired median for culling relative to all full was 0.662,
0.733 and 0.753 by ascending height. The tails varied widely. For
example individual rounds at 1080p gave visible-full p95 from 2.34
through 6.48 ms. At 1440p the one-pixel case drew exactly the same
geometry as visible full and their p95s were 3.20 and 5.15 ms.

This supports a reduction in median cost for this pass and a quality
choice within a ceiling. It does not establish improved tail latency,
input response or whole-frame cadence. The run has no window, other
scene objects, shadows, gameplay, T3 adapter or browser integration.
Keep the mechanism opt-in. Measure the complete path separately before
choosing a default budget.

### Reproduction

Use the local S6 route, the same Rust build settings as
[the previous comparison](22-indexed-draws.md#reproduction), the local
object conversion environment and the same adapter. The example runs
the oak upload checks first. Its CSV contains preflight image counts
repeated for each timed round. Sum these counts for round zero only.

```sh
s=bench/out/agent-roadmap/s6-city
out=$(mktemp -d)
node worlds/ville-paris/export-s6-trees.mjs "$(cat "$s/graded-path")" \
  "$s/graded-replay/receipt.json" "$out/trees"
python3 -B crates/osage-render/examples/indexed/prepare.py "$out/trees"
WGPU_BACKEND=vulkan cargo run --release --locked --offline -p osage-render \
  --example indexed -- "$out/trees" --detail > "$out/view.csv"
```

The local evidence directory is `bench/out/view-detail-20261228/`.
The generated level SHA-256 was
`35343f0faef7586f549f4b6f3f84319247e40bd55ad30a4fb58562c7b6f356cf`.
The timing CSV SHA-256 was
`ea4d766d538bddcd500a728850a43583a98b7775e1def13db2f4a469de07e497`.
