---
type: Algorithm
title: Paris canopy delta lanes
description: Reduce encoded island tree traffic while preserving bitwise geometry and triangle order.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_canopy.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, geometry]
sources:
  - id: meshopt
    title: meshoptimizer vertex and index sequence codecs
    resource: https://github.com/zeux/meshoptimizer/tree/v1.1/js
generated: { by: "OpenAI/Codex", at: "2026-12-20T06:07:35Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The detailed [island grove](../modules/paris-city-canopy.md) exceeds
the encoded cache budget. Camera turns repeatedly fetch its full payload.

# Idea

Use [byte lanes](paris-trace-pages.md) with modular differences for
positions and signed differences for successive vertex indices.

# Method

Before DEFLATE, keep the 4,652-byte proxy prefix. For each of twelve
byte offsets in a float32 position triple, emit the first byte followed
by differences modulo 256 along the vertex sequence. Concatenate both
index arrays in draw order. Starting at zero, interpret each difference
modulo 65,536 as a signed 16-bit value d. Encode nonnegative values as
2d and negative values as −2d−1. Store all low bytes then all high
bytes. Keep RGB bytes unchanged. Restore positions and indices by
prefix sums in the original widths before constructing geometry.

# Invariants

Only canopy/4 uses this transform. Its separate coarse object remains
unchanged. All decoded bytes must match canopy/3, including the complete
middle index sequence.

# Cost

One scratch buffer the size of the larger transformed section per
full decode, 220,980 bytes on the pilot. Both transforms are linear.
The proxy has no extra allocation.

# Failure modes

A malformed delta can affect later values. Verify the digest and size,
then run the usual index, finiteness and placement checks after decoding.

# Alternatives

Meshoptimizer[^meshopt] with vertex coding, index sequence coding
and outer DEFLATE compressed the payload further. It requires a decoder
in the browser distribution. The opt-in format uses existing primitives.

# Oracle

Run the [canopy test](../modules/paris-city-canopy.md#knowledge).
Compare the whole decoded buffer with the original and reject a
rehashed index sequence starting with a negative unit delta.

# Reuse

Select `--compact-canopy` when cooking an inventory. Compare page
bytes and committed memory on the [reader circuit](../oracles/paris-reader-circuit.md).

[^meshopt]: Index sequence mode preserves individual index order.
