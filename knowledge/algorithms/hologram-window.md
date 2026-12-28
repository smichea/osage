---
type: Algorithm
title: Native hologram view windows
description: Select the neighbouring directions for every point of a stand-in and replace the texture arrays as the eye moves.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/src/footprint.rs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, holograms, streaming, native]
sources:
  - id: clipmaps
    title: GPU Gems 2, Terrain Rendering Using GPU-Based Geometry Clipmaps
    resource: https://developer.nvidia.com/gpugems/gpugems2/part-i-geometric-complexity/chapter-2-terrain-rendering-using-gpu-based-geometry
  - id: ranges
    title: Godot visibility ranges
    resource: https://docs.godotengine.org/en/stable/tutorials/3d/visibility_ranges.html
  - id: singleflight
    title: Go singleflight, suppressing duplicate work
    resource: https://pkg.go.dev/golang.org/x/sync/singleflight
  - id: accuracy
    title: WebGPU Shading Language floating point accuracy
    resource: https://www.w3.org/TR/WGSL/#floating-point-accuracy
generated: { by: "OpenAI/Codex", at: "2026-12-22T01:33:46Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A fragment on a hologram reads four neighbouring directions.
A missing column or row can alias a different direction in the
array. Keeping the full grid loaded costs 105 layers per map in
the 21 × 5 woods example. A 5 × 3 window needs only 15.

# Idea

Bound the directions of the actual rectangle or box in the
coordinate frame of the fragment shader. Choose a size per axis.
Keep the overlapping layers of a moving window[^clipmaps] and
separate the thresholds for expansion and contraction[^ranges].

# Method

In [footprint.rs](https://github.com/smichea/osage/blob/main/crates/osage-hologram/src/footprint.rs)
subtract the world centre of the stand-in from the eye. Undo the
yaw and bound the transformed box by summing the absolute values
of the three rotated half-axes. The depth extends behind the
front face. A rectangle has zero depth.

* The azimuth extrema occur at horizontal corners unless the box
  meets the negative Z ray from the origin or includes the
  vertical axis. Across this cut keep the whole clamped range.
* Elevation is the angle of Y above the horizontal. In the upper
  half-space its maximum uses the nearest horizontal distance,
  which can occur inside an edge. In the lower half-space its
  maximum uses the farthest distance. Reverse for the minimum.
* Expand the bounds by 0.1° as a rounding allowance[^accuracy].
  Project into each regular grid axis, clamp and include the
  successor of the upper floor. Keep the current origin if it
  fits. Otherwise centre the new window and clamp its start so
  neither extreme can escape.
* Reserve two slots for interpolation. Go wide if the spread
  exceeds the remaining capacity. Return at half capacity. For
  two slots check the actual neighbours. A single-view axis
  uses its only view. At the azimuth cut wait for half a grid
  step of clearance before returning.

[Slide and fill](https://github.com/smichea/osage/blob/main/crates/osage-hologram/src/lib.rs) update
matching layouts in place. A resize or format change gets new
arrays. Queue four layers per frame, three writes per layer.
Keep the drawn set until every write has been submitted. Reject
a failed batch, a replacement that no longer covers the eye or
a resize made redundant by returning to the drawn size.

D-1119 also shares a missing triplet within the current batch[^singleflight].
Keep the first uncached key for each worker and stop at the first
additional distinct miss. A key combines the colour, depth and
normal identifiers and the reduction factor. Compare against at
most four keys. This avoids launching identical workers when one
streamed view stands in for many layers. Each destination still
gets its own writes.

# Invariants

Selection uses the same yaw and floor plus successor convention
as [the shader](https://github.com/smichea/osage/blob/main/crates/osage-hologram/src/hologram.wesl).
The selected window contains both neighbours of each bounded
coordinate. The slot of a column and row is the pair of their
remainders modulo width and height. The three arrays, window and
source metadata of a replacement change together.

# Cost

Constant work per stand-in to find the bounds, with four azimuth
and two elevation angle evaluations outside the cut. For a fixed
layout the upload cost follows changed layers. A resize needs
both sets of arrays during the transition. A 105-layer replacement
takes at least 27 frames of submissions. The reduced CPU picture
cache can still retain the full grid after retreat.

# Failure modes

One active eye, regular nonempty grids and compatible RGBA views
are assumed. The guard cannot cover arbitrary world coordinate
error. Very fine steps can keep an axis wide. During a resize the
old set can lack directions needed by a moving eye. A submitted
write is distinct from a GPU completion fence. In-place updates
already visible to the material have no rollback on queue loss.

# Alternatives

The full grid is the coverage reference. The earlier central
sphere estimate ignores the offset and depth of the displayed
geometry. Doubling a count that includes both neighbours prevents
a three-view window from returning and usually traps five as well.

# Oracle

Run `cargo test -p osage-hologram --lib`. The ray sweep checks
30,492 point samples across two depths, three yaws and seven eyes.
The [Bevy tests](https://github.com/smichea/osage/blob/main/crates/osage-hologram/src/window_tests.rs)
drive the real systems with simulated queue acknowledgements.
They exercise 15 → 105 → 15 layers, a failed last write, a reversal
at another azimuth, incompatible dimensions and first-frame
submission with one available triplet. The [revisit checks](https://github.com/smichea/osage/blob/main/design/11-roadmap-review.md#preparing-the-same-views-twice)
separate payload retained from work repeated. No GPU is required.
See D-1113, D-1115, D-1118 and D-1119.

# Reuse

Any array holding a rectangular subset of an evenly sampled field
of views, when each lookup needs the floor and its successor.

[^clipmaps]: Toroidal updates preserve overlapping texture data.
[^ranges]: Visibility ranges can use different margins at a transition.
[^accuracy]: The permitted f32 atan2 error motivates a guard near the cut.

[^singleflight]: Unlike concurrent callers sharing a result across requests, the scope here is a single synchronous preparation batch.
