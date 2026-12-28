---
type: Algorithm
title: Moving skyline windows
description: Keep the last complete skyline visible while staging a changed set of building pages.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-skyline.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, geometry]
sources:
  - id: descent
    title: Streaming the descent
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/descent-pages.js
  - id: reader
    title: District reader
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/src/paging/reader.rs
generated: { by: "OpenAI/Codex", at: "2026-12-19T03:48:28Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A camera moves while reads are pending. Dropping pages before their replacements arrive can expose a partial skyline.

# Idea

Keep the previous selection until every requested page is ready. Reuse shared resident and pending pages as in the descent reader.[^descent]

# Method

Intersect the closed XZ window with all actual page bounds. Coalesce identical requests. For changed selections retain visible pages and any staged pages still needed. Cancel obsolete reads and iterate missing descriptors in directory order. Verify unique building IDs across the resulting selection before synchronously changing the scene group. Release retired geometry on commit and release only staged geometry on failure.

## Directory changes

For a standalone skyline, put the new directory in the same queue
as movement. Check the frame, page keys, sizes, counts and union
bounds. Match pages by digest, length, building count and bounds.
An identical payload with changed bounds still needs a new origin.
Stage the intersecting pages in directory order and run the same
building identity check before replacing the visible set. On commit
publish the new directory, drop obsolete encoded entries and reset
both the movement margin and the camera index. An intervening move
uses the previous committed directory. The old visible meshes remain
available throughout the read.

# Invariants

One page read runs at a time. A superseded request resolves false. A late result from an aborted read is disposed even if the reader ignored cancellation. The caller owns the material. Disposal invalidates later updates.

# Cost

A [movement bound](paris-walk-stream.md) allows nearby updates to reuse the last directory scan. An optional [walking camera](paris-walk-views.md) adds a separate [frustum query](paris-camera-index.md). Commit scans the selected building IDs. Transient buffers can include both complete selections. With immediate eviction a completed move reads exactly the newly entered pages when no request overlaps it in time. Optional terrain joins the same selection and uses [shared normals](paris-terrain-normals.md). Optional [crossing pages](paris-river-pages.md) join the selection by actual bounds. Snapshot bytes count typed positions, colours, normals and indices including staged meshes. Decoding scratch, scene objects, drivers and GPU memory are outside that count.

With the optional [encoded page cache](paris-page-cache.md), a newly entered page can skip its external read. Its geometry is still decoded again. The byte budget and statistics are separate from the decoded snapshot.

# Failure modes

A reader ignoring cancellation delays subsequent loads. With one request in flight a large window can be slow. A failed transfer preserves an older view which may be outside the camera frustum. The caller must retry.

# Alternatives

The district reader uses extra eviction distance to avoid repeated edge crossings.[^reader] Immediate retirement makes retained bytes predictable for the current test. Repeated fresh boots also retire old geometry but read every shared page again.

# Oracle

The [D-736 revision test](../oracles/paris-skyline-reload.md)
compares replacement bytes and peak geometry with full reloads.
It covers directory and page cancellation independently.

Run `python3 -m unittest test_city_skyline` from `worlds/ville-paris`. Ten synthetic round trips across five pages give 61 two-page windows. The initial pair plus 60 one-page changes require 62 page reads against 122 for fresh boots. The two directories are each read once. Buffers return to 84 bytes after every move and peak at 126 during these adjacent moves. Separate cases cover a corrupt replacement after partial success, a shared delayed read, ignored cancellation and disposal during loading.

The optional [pilot check](../modules/paris-skyline.md) leaves and revisits a single page. It compares all 64,782 bytes of position and index buffers, source ranges and mesh translation. Neither run measures the two-hour S7 circuit.

# Reuse

Call the [skyline loader](../modules/paris-skyline.md) once per pinned directory pair. Keep the returned group attached across updates.

[^descent]: The descent reader tracks in-flight requests and restores coarse parents on eviction.
[^reader]: The district reader retains resident pages beyond the entry radius.
