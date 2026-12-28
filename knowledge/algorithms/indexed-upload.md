---
type: Algorithm
title: Shared indexed draws on the device
description: Upload nested geometry once and address its local indices from a tracked render pass.
resource: https://github.com/smichea/osage/blob/main/crates/osage-render/src/indexed.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [rendering, geometry, lod, bevy, wgpu]
sources:
  - id: design
    title: D-1274 tracked draws
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1274--bind-shared-procedural-buffers-in-a-tracked-render-pass
  - id: tracking
    title: Bevy 0.20.1 tracked render pass
    resource: https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_render/src/render_phase/draw_state.rs
  - id: base
    title: wgpu base vertex support
    resource: https://docs.rs/wgpu-types/30.0.1/wgpu_types/struct.DownlevelFlags.html#associatedconstant.BASE_VERTEX
generated: { by: "OpenAI/Codex", at: "2026-12-28T11:36:49Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Expanding each [nested selection](indexed-levels.md) to a standalone
mesh duplicates samples and index patterns before a GPU can use them.

# Idea

Bind a single vertex array and a single local index array. Preserve
the caller's draw order, poses, material choices and view membership.
Keep the draw ranges on the CPU.[^design]

# Method

1. Check that the plain vertex record has nonzero stride aligned to four
   bytes, fits the device stride limit and has a vertex slot available.
   Check both byte lengths against the buffer limit before creating either
   buffer. Empty geometry needs no device allocation.
2. Upload each array once. For a draw with first index i and count n,
   submit indices in the half-open interval [i, i+n). Bind the whole
   vertex array and add the source's signed base to each fetched index.
3. On devices without base vertex support, bind the vertex subrange
   starting at base times stride and spanning the source vertex count
   times stride. Set the base to zero.[^base]
4. Supply a separate range of instances. Keep draw state tracking active
   so consecutive compatible bindings can be reused.[^tracking]

# Invariants

Local indices refer to exactly one source. Several draws may reuse them.
Both strategies give identical attribute values. A shader reading the
built-in vertex index sees different numbers when the base is nonzero.
The material and instance inputs belong to the caller.

# Cost

For a nonempty batch the logical GPU buffer bytes are the vertex count
times its stride plus four bytes per index. Each draw keeps a 16-byte
CPU descriptor. Staging, allocator overhead, alignment outside the
buffers and the lifetime of earlier revisions need separate budgets.

# Failure modes

The caller must match the vertex layout and pipeline. Device limits do
not guarantee free device memory. A missing selection, an empty range
or a base outside the signed range produces no draw and returns false.
Choose a vertex slice for a large base. A change to visible history
requires selecting and preparing the appropriate revision again.

# Alternatives

Use a normal Bevy mesh when no ranges overlap. Identical placements
with one material can share an instance range. World-space bounds,
culling, sorting or a custom transform shader may preclude grouping.

# Oracle

Run `cargo test -p osage-render indexed::` for preflight and addressing.
Run `cargo run --release -p osage-render --example indexed` to compare
both binding modes with independent uploads of the same oak levels.
The [example](https://github.com/smichea/osage/tree/main/crates/osage-render/examples/indexed)
checks all pixels and rejects empty tiles. Its optional directory input
comes from the [S6 exporter](https://github.com/smichea/osage/blob/main/worlds/ville-paris/export-s6-trees.mjs).
The [Iris Xe results](https://github.com/smichea/osage/blob/main/research/22-indexed-draws.md)
separate measured geometry bytes, tree pass timings and whole-scene cadence.

# Reuse

Prepare `GpuIndexedBatch::upload` when the selected geometry changes.
Release the source arrays if no other CPU user needs them. In a Bevy
tracked pass, set the pipeline and instance data, then use `draw` or
`draw_local` with a selection index and an instance range. Keep the
uploaded geometry alive for all consuming passes.
For [per-placement choices](resident-detail.md), `draw_choices`
validates all keys and triangle charges before submission. It merges
only adjacent equal ranges within one material and instance layout.

[^design]: D-1274 separates common geometry from application-specific materials.
[^tracking]: Bevy tracks the buffer identifier, slice offset and length.
[^base]: Check the adapter's downlevel flags before using nonzero vertex bases.
