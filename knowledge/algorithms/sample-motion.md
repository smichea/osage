---
type: Algorithm
title: Reusing filtered triangles in motion
description: Keep a compact index list while the projected motion of its whole placement stays inside a reserved interval.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/sample-motion.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, web, geometry, reflections]
sources:
  - id: events
    title: Temporally coherent conservative visibility
    resource: https://www.sciencedirect.com/science/article/pii/S0925772198000376
  - id: moving
    title: Laine et al., Clipless dual-space bounds for faster stochastic rasterization
    resource: https://doi.org/10.1145/1964921.1965001
  - id: intervals
    title: Physically Based Rendering, fourth edition, Interval Arithmetic
    resource: https://pbr-book.org/4ed/Utilities/Mathematical_Infrastructure#IntervalArithmetic
  - id: phase
    title: Unreal Engine frame update offsets
    resource: https://dev.epicgames.com/documentation/unreal-engine/API/Runtime/Engine/Engine/FAnimUpdateRateParameters?application_version=5.5
generated: { by: "OpenAI/Codex", at: "2026-12-21T20:35:36Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A small change of camera can invalidate every index list of
the [sample filter](sample-filter.md). Rebuilding them together
concentrates CPU work and transfers in one frame.

# Idea

A visibility result can survive changes of view until an
event invalidates it[^events]. Reserve a range of possible
sample displacements at construction. Bound the movement of
the projected geometry[^moving] independently for every new
view. Redraw with the current transform and lighting.

# Method

Use the cube of half extent `e` about the local origin that
contains every vertex. Let A be the matrix used to compact
the list and B the current local-to-clip matrix. For each
axis write the homogeneous numerator as X and the common
denominator as W. Put `q = X(0)/W(0)` and `N = X − qW`.
The residual N has zero constant term. At each point,

```text
XB/WB − XA/WA = qB − qA + (NB − NA)/WB − NA (WB − WA)/(WA WB).
```

For a linear form let `L(F)` be `e` times the sum of absolute
spatial coefficients. Use `w = W(0) − L(W)` as the lower
bound on W and require both bounds to be at least two.
Set `D = |WB(0) − WA(0)| + L(WB − WA)`. The displacement
interval[^intervals] has centre `qB − qA` and radius
`(L(NB − NA) + L(NA) D/wA)/wB`. Multiply both by half the
axis resolution and add one millionth of a pixel to the
radius. Subtract the coefficients before taking magnitudes
to cancel common motion.

On a miss, use the previous view and B to predict the next
range on each axis. Allow padding when the previous compact
list used less than 80% of its capacity and both displacement
intervals fit within ±0.1 pixels. Scale the signed endpoints
by 3.1, include zero and clamp to ±0.1. Stagger[^phase] the
first padded list per placement with factors 0.1, 1.1, 2.1
and 3.1 in turn. Without a usable prediction keep zero pads.

Shift each projected coordinate by its interval midpoint
and enlarge the usual 0.08-pixel margin by its half width.
For either diagonal add both enlarged margins. Store B as
the new anchor. To reuse that list, the displacement from
its anchor must fit inside both reserved intervals. Exact
matrix equality also suffices.

# Invariants

Retain the sample filter's eligibility checks. Require the
same target dimensions and projection directions. A cache
hit updates only the previous view used for prediction.
Never advance the anchor until rebuilding. If compaction
overflowed, keep drawing the original geometry. A bound of
at most 0.1 pixels can defer the next attempt in that case.

# Cost

One additional matrix and two intervals per participating
placement. Constant CPU work per reuse. The index allocation
limit stays at 40% of the source triangles. Retaining more
triangles can increase raster work and the first transfer.

# Failure modes

A turn or a reversal can exhaust the reserve immediately.
Unfavourable projections can spend more CPU and still send
the full source. Phasing cannot cap the cost of the first
movement or a cut. The numerical allowances and single-sample
raster assumptions still require checks on each device.

# Alternatives

Use the exact matrix key, a symmetric ±0.05-pixel margin,
or complete geometry. Reusing the colour image across motion
can change highlights and depth.

# Oracle

```sh
node --test crates/osage-hologram/web/sample-{motion,filter}.test.mjs
python3 worlds/ville-paris/check-courtyard-motion.py "$BUILT" "$MANIFEST" "$OUT" --bridge-sample-motion "$LIVE/receipt.json"
```

Check the displacement against projected points, including
the corners and a changing divisor. Verify each reused list
contains the exact selection in order. Compare display bytes,
updated mirror components, shadow and main draws, uploads
and selection time on the [graded route](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#reusing-sample-lists-in-motion-d-1075).
Time the mirror separately.

# Reuse

Prepare `sampleFilter(source, meshes, 'motion')` once for a
static model. Use `'fixed'` for the symmetric comparison.
Omitting the third argument keeps exact reuse.

[^events]: [Conservative visibility over time](https://www.sciencedirect.com/science/article/pii/S0925772198000376).
[^moving]: [Bounding moving projections](https://doi.org/10.1145/1964921.1965001).
[^intervals]: [Interval arithmetic](https://pbr-book.org/4ed/Utilities/Mathematical_Infrastructure#IntervalArithmetic).
[^phase]: [Frame update offsets](https://dev.epicgames.com/documentation/unreal-engine/API/Runtime/Engine/Engine/FAnimUpdateRateParameters?application_version=5.5).
