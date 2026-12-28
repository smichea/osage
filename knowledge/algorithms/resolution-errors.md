---
type: Algorithm
title: Measuring detail and resolution on one display
description: Separate changes to selected geometry from changes to the source grid using paired WebGL readbacks.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/check-resolve-grids.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, web, resolution, upscaling, validation]
sources:
  - id: grid
    title: Matched column submissions and output grids
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-bridge-profiles.mjs
  - id: filter
    title: Display-space filters
    resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/spatial-resolve.mjs
  - id: original
    title: Edge and frame comparisons in a moving view
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-reconstruction.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-22T06:17:50Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A smaller image usually has fewer pixels that can differ. The
renderer may also choose different geometry for a smaller view.
Counting changed pixels on the two original grids confounds the
two effects.

# Idea

Use the largest all-fine capture as the reference. Reconstruct
both a smaller all-fine image and the corresponding selected
image on that same grid using the [display pass](spatial-resolve.md)[^filter].
One comparison holds geometry fixed. The second holds grid
and filter fixed.

# Method

For each opaque RGB byte, let R be the reference, F the enlarged
fine image and A the enlarged selected image. Use signed
differences S = F − R, G = A − F and T = A − R. Accumulate
squares separately. Require the exact integer identity
ΣT² = ΣS² + ΣG² + 2ΣSG. The interaction can have either sign.
Divide each energy by three times the number of pixels before
taking the square root. Repeat on the same reference edge mask
for all methods. As in the [moving study](../oracles/viaduct-motion.md)[^original],
an edge requires a difference of at least 24 in any reference
channel from the left or lower neighbour.

Count a pixel above 16 when the largest absolute RGB difference
exceeds 16. Count threshold crossings in both directions from S
to T. `changed` counts pixels where G is nonzero and `localSize`
sums S² across their RGB components. This shows how the size
error compares locally when geometry changes only a small
part of the frame.

# Invariants

Check camera and lighting, source identity, full-detail
submissions, other triangle counts and the baked field[^grid].
Decode RGBA8 in bottom-up order. Match every original WebGL hash
before using the pixels. Require exact identity on a full-size
bilinear pass. Clear to transparent before each comparison and
reject any non-opaque output. Check native threshold counts
against the source record.

# Cost

One pair of full-screen draws and two complete readbacks per
smaller input, pose and filter. The reduction is linear in
display pixels. The software check also verifies native images
and the optional Hermite shortcut. Keep it outside the frame loop.

# Failure modes

S includes effects of texture sampling, shading and any other
resolution-dependent work that survives the fixed geometry.
G measures changes after filtering. Two different shapes can
miss the same low-resolution pixel. Neither term predicts frame
latency, motion stability or whether an observer notices a change.

# Alternatives

[Native pairs](../oracles/viaduct-motion.md#output-grids) need no
upsampling. To measure lost geometry at fixed fine sampling, replay
the saved low-resolution choices in a new high-resolution draw.

# Oracle

Run the [browser comparison](../oracles/render-modules.md#captured-grids).
The Node controls exercise cancellation, reinforcing errors,
thresholds, edge boundaries, alpha and flat cell counts.

# Reuse

Call `resolutionErrors(width, reference, fine, selected)` with three
equally sized opaque RGBA8 byte arrays in the same orientation.
Use `flatCells(bytes, w, h, width, height)` on an aligned source
to count output locations and aligned two-by-two groups where
all four central samples agree. The group count requires even
output dimensions.

[^grid]: [Source grids](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-bridge-profiles.mjs).
[^filter]: [Spatial filters](https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/spatial-resolve.mjs).
[^original]: [Original edge mask](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-reconstruction.mjs).
