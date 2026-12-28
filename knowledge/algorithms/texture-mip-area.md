---
type: Algorithm
title: Area filtering for odd texture dimensions
description: Preserve edge contributions while reducing a texture in place.
resource: https://github.com/smichea/osage/blob/main/crates/osage-content/src/material.rs
licence: MIT OR Apache-2.0
status: draft
tags: [textures, rendering, content]
sources:
  - id: image
    title: Image 0.25.10 sampling
    resource: https://github.com/image-rs/image/blob/v0.25.10/src/imageops/sample.rs
generated: { by: "OpenAI/Codex", at: "2026-12-20T06:16:45Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A two-by-two box loses the last column or row when the axis length is odd.

# Idea

Give every pixel a share proportional to its overlap with the output
footprint, including fractions of edge pixels.

# Method

For an axis of length 2m+1 reduced to m, output x covers source pixels
2x to 2x+2 with weights m−x, m, x+1. Use equal weights for even axes
and a single unit weight for length one. Multiply horizontal and vertical
weights, accumulate in linear space and divide by the total. Normalize
normals before the next level. Write in row order over the consumed
prefix. Future footprints start after the output just written.

# Invariants

All positive dimensions reach one pixel. Even and singleton pairs use
the original four-sample sum order. Keep unquantized inputs between levels.

# Cost

At most nine reads per reduced pixel. The input allocation remains
live until completion. A 2048-square source avoids a separate first
reduction of 12 MiB and a discarded 16 MiB RGBA copy at different stages.
These are allocation sizes, not a measured peak RSS saving.

# Failure modes

Reject zero dimensions and inconsistent input lengths. Normalization
is nonlinear, so the final mean guarantee concerns linear scalar data.

# Alternatives

The image thumbnail routine[^image]
rounds block boundaries on shrinking axes. Fractional coverage avoids
assigning a central source pixel wholly to one side.

# Oracle

Run `cargo test -p osage-content`. Compare fractional intersections,
a last-corner impulse, 289 linear means, sRGB conversion and normals.

# Reuse

The [shared content loader](../modules/osage-content.md) applies this
to tiled materials before upload.

[^image]: Compare the block boundaries in the thumbnail implementation.
