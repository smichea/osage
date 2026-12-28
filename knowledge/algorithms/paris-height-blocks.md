---
type: Algorithm
title: Paris walk height blocks
description: Share repeated groups of 64 height samples across a sparse walk grid with constant time lookup.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/walk/heights.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, navigation, compression]
sources:
  - id: parquet
    resource: https://parquet.apache.org/docs/file-format/data-pages/encodings/
    title: Apache Parquet encodings
  - id: deflate
    resource: https://www.rfc-editor.org/rfc/rfc1951
    title: RFC 1951 DEFLATE
generated: { by: "OpenAI/Codex", at: "2026-12-17T23:30:13Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A thin diagonal path and the bridge occupy a small part of their axis-aligned rectangle. The [Cygnes link](../modules/grenelle-cygnes-access.md) needs all its ground samples, including holes, to agree with the dense reference.

# Idea

Use dictionary coding[^parquet] on whole blocks of float bits. Keep fixed width indices for direct lookups by the server.

# Method

With no height_encoding key, read one little-endian f32 per cell. For `blocks64-v1`, take the grid in row order, including across row boundaries. Group consecutive sets of 64 cells and pad the last with zero bytes. Assign a u16 to each distinct 256-byte block in order of first occurrence. Write one little-endian index per block, followed by the concatenated dictionary entries. Retain the raw format if the dictionary exceeds 65,536 entries or the new file would be at least as large. To query cell i read index floor(i / 64), then sample i modulo 64 within that dictionary entry. The region builder borrows dense rows or materialises two adjacent dictionary rows.

# Invariants

Check dimension multiplication and lengths, reject unknown encodings and validate every block reference before exposing the grid. Preserve signed zero and NaN payloads. Clones with different radii continue to share the height allocation. Clearance and route semantics are unchanged.

# Cost

Two bytes per 64 cells plus 256 bytes per distinct block. The ordinary clearance mask still uses one bit per cell rounded up to whole u64 words. The cooker builds the dense grid first. Resident height payload excludes metadata, temporary input bytes and auxiliary route data.

# Failure modes

A highly varied surface may have nearly as many distinct blocks as groups. Fixed size indices introduce a second memory access. An older reader expecting raw floats cannot consume a packed manifest.

# Alternatives

DEFLATE[^deflate] achieved a smaller file on the same input. Whole-stream decompression would recreate the dense heights for queries. Sparse occupancy alone cannot preserve every ground height.

# Oracle

The [height storage trial](../oracles/grenelle-route-geometry.md#cygnes-height-storage-trial-2026-12-17) compares all float bits, clearance, navigation and replay.

# Reuse

Select `--compact` in the Cygnes access cook. The movable bollard uses the [shared visit height reader](../oracles/grenelle-route-geometry.md#shared-visit-height-reader) for either format. Construct the accessor in the receiving thread after cloning the bytes.

[^parquet]: Apache Parquet [encoding descriptions](https://parquet.apache.org/docs/file-format/data-pages/encodings/).
[^deflate]: [RFC 1951](https://www.rfc-editor.org/rfc/rfc1951).
