---
type: Algorithm
title: Stratified tree transition mask
description: Vary complementary tree coverage across small cells while maintaining exact local counts.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/conditions.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, vegetation]
sources:
  - id: gradient
    resource: https://github.com/mrdoob/three.js/blob/r187/src/nodes/utils/PostProcessingUtils.js
    title: Three.js r187 interleaved gradient noise
generated: { by: "OpenAI/Codex", at: "2026-12-17T00:36:01Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Bayer coverage produces a regular checkerboard during the [island tree handover](cygnes-grove.md). The river mirror also shows this pattern.

# Idea

Retain the exact counts of the 4 by 4 lattice but permute the order within each block. Keep the mask in the visible and mirror views.

# Method

Generate a 64 by 64 byte texture seeded with 127. In each block split ranks zero through fifteen into four consecutive groups. Randomly assign the four ranks in each group to different quadrants. Each quadrant independently assigns its four groups to its four pixels. Repeat the texture in screen coordinates using integer texel fetch. Keep ranks below the visible level on the detailed tree and the complementary ranks on the proxy. The [fixed light pass](cygnes-casters.md) uses unmasked detailed models.

# Invariants

At level k exactly k pixels in every aligned block use the detailed model. Each aligned quadrant contributes one additional pixel at each quarter. Both meshes use the same threshold within each pass. The lookup is static across frames.

# Cost

One shared 4 KiB R8 texture. Partial coverage costs one lookup per fragment before lighting. The two endpoints bypass sampling.

# Failure modes

The mask repeats every 64 pixels. Window counts vary across unaligned boundaries. Overlapping silhouettes still look stippled. Shadow and eye silhouettes can differ at a distance. High-frequency motion and multiple simultaneous transitions need separate checks.

# Alternatives

The Bayer lattice has zero sliding count error at midpoint. Interleaved gradient noise[^gradient] avoids the texture and is more uniform in the sliding window test, but has stronger short-range correlation.

# Oracle

The [mask trial](../oracles/grenelle-route-geometry.md#stratified-grove-mask-trial-2026-12-17) compares the three masks and checks actual shadow submissions.

# Reuse

Both opaque meshes must use the same pixel coordinates, rank texture and level. The shader requires WebGL2 and the Three.js standard and depth material includes.

[^gradient]: Three.js [post-processing utilities at r187](https://github.com/mrdoob/three.js/blob/r187/src/nodes/utils/PostProcessingUtils.js).
