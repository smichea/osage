---
type: Algorithm
title: Projected detail for a surface of revolution
description: Predict the radial error, buffer bytes and triangles of a complete lathe before choosing its sector count.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/lathe-detail.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, procedural, geometry, lod, textures]
sources:
  - id: lathe
    title: Three.js r187 LatheGeometry
    resource: https://github.com/mrdoob/three.js/blob/r187/src/geometries/LatheGeometry.js
  - id: index
    title: Three.js r187 index width selection
    resource: https://github.com/mrdoob/three.js/blob/r187/src/utils.js
  - id: profile
    title: Bloodshot profile coordinates and ring topology
    resource: https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/geometry/mesh/mesh3d_primitives.blood#L140-L281
generated: { by: "OpenAI/Codex", at: "2026-12-28T08:56:22Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Eight sectors can make a nearby post look polygonal. A distant copy
may already look round. The [shared planner](detail-budget.md) needs
the cost and projected error of each choice before allocating a mesh.

# Idea

Keep the profile fixed. The largest gap between a circular ring and
its polygon lies halfway along an edge of the widest ring. Price the
buffers using the exact topology of a full Three.js revolution[^lathe].

# Method

1. Read at least two finite pairs of radius and height in metres.
   Radii must be nonnegative and their maximum `R` positive. Take a
   nonnegative projection scale `p` in pixels per metre. Replace positive
   infinity at the near plane with the largest safe JavaScript integer.
2. Visit increasing integer sector counts `s ≥ 3`. The defaults are
   8, 16, 32 and 64. For each, the chord midpoint lies at radius
   `R cos(π/s)`. Compute the gap in pixels as `2 R p sin²(π/(2s))`
   to avoid subtracting nearly equal numbers for fine meshes.
3. For `n` profile points, count `V = (s + 1)n` vertices and
   `I = 6s(n − 1)` indices. The extra column duplicates the seam
   at U = 0 and U = 1. Each vertex holds eight 32-bit floats for
   position, normal and UV. Each index costs two bytes up to 65,535
   vertices and four thereafter. Index 65,535 is reserved[^index].
4. Report `s` as the key, `32V + I × index width` bytes, `I/3`
   triangles per placement and the projected gap. Reject non-finite
   errors or arrays whose position or index count exceeds 2³² − 1
   scalar elements.

# Invariants

Increasing the sector count decreases the geometric gap and increases
both costs. Two placements of the same mesh share one allocation.
Both contribute triangles. Use the larger projected error at each
level. Changing the sector count preserves every profile point.

# Cost

For `k` choices, planning takes O(n + k) time and O(k) output space.
A five-point profile at eight sectors needs 1,824 bytes and 64
triangles per draw. At 64 sectors it needs 13,472 bytes and 512
triangles per draw. These counts exclude construction scratch space,
driver padding and material textures.

# Failure modes

The gap measures radial deviation at the supplied scale. It misses
errors in the profile, normals and texture coordinates. Three.js
retains both triangles even if one collapses at the axis. Splitting
creases, dropping degenerate triangles or adding tangents changes the
cost formula. The native Rust generator has a separate layout.

# Alternatives

The [profile study](https://github.com/smichea/osage/blob/main/research/bloodshot-geometry.md#2-a-profile-is-a-useful-first-test-for-all-generators)
shows why adding sectors cannot fix stretched textures. Three.js gives
each of the four segments of the test post one quarter of V. With a
hypothetical 256-row texture, a segment of length `d` receives `64/d`
texels per metre. The range is 22.1 to 302.0, a ratio of 13.69.

Bloodshot offers a distance-based V coordinate[^profile]. Divide the
cumulative length in the radius-height plane by the total length.
For this 3.63137 m profile the predicted density is 70.50 texels per
metre throughout. This gives fewer texels to the short lip. Density
around the circumference still changes with radius.

# Oracle

Run `node --test crates/osage-procedural/web/lathe-detail.test.mjs`.
The tests compare generated arrays, triangle counts and chord midpoints,
including the index width boundary. The [mixed WebGL scene](https://github.com/smichea/osage/blob/main/tools/asset-studio/trees/measure-detail.mjs)
checks uploads and draws for one or two posts sharing a mesh.

That post currently has no texture. The density comparison is an
analytical prediction. A future test should hold the profile and
camera fixed at each sector count, require a maximum to minimum V
density ratio of at most 1.01 with unchanged costs and seam positions,
and inspect the lip under grazing light.

# Reuse

Call `latheDetail(id, points, pixelsPerMetre, segments)` with a stable
resource id and an array of Three.js `Vector2` points. Submit one entry
per placement. After the planner admits a level, build a single
`LatheGeometry(points, key)` for that id and share it across placements.

[^lathe]: Three.js r187 emits one full profile per angular sample.
[^index]: Three.js selects the index width from the largest referenced vertex index.
[^profile]: Bloodshot supports accumulated profile distance, optional crease splits and special handling at the axis.
