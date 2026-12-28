---
type: Attested Computation
title: Replace a resident Paris skyline page
description: Measure bytes and verify mesh reuse when a building changes in a standalone editor.
status: draft
tags: [oracle, paris, streaming]
runtime: shell
parameters:
  - { name: footprint, type: path, required: true }
  - { name: initial, type: path, required: true }
  - { name: edited, type: path, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-skyline-reload.mjs
  receipt: [changed, fresh, elapsed, pages, initialBytes, peak]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-skyline-reload.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-19T03:48:28Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Inputs

Run `python3 -m unittest test_city_skyline` in `worlds/ville-paris`.
A synthetic roof changes the global bounds. Set both
`OSAGE_SKYLINE_VISIT` and `OSAGE_SKYLINE_EDIT` to the connected
D-709 manifest beginning 5be8f77b to exercise the [pilot edit](../algorithms/paris-skyline-pages.md#editing-a-skyline).
The two skyline directories share an object store. The window
includes all published buildings.

# Computation

Keep the initial fitted walls resident. Reject corrupt directory and
payload bytes, incompatible elevation, inconsistent bounds and two
objects claiming the same building. Hold each of the two reads in
turn and issue a movement update. Even if cancellation is ignored
by the reader, the superseded revision must never become visible.
Repeat successfully and check that all but one mesh retain object
identity and exactly one geometry retires. Compare ranges, origins,
indices, positions and fitted bays with a clean load of the edited
revision. Evict everything and compare again after return. Dispose
during a final directory read.

On 2026-12-19, Node 26.12.0 on an i5-1335U, without rasterization,
the one-page edit and fresh load each read 37,088 skyline bytes.
The seven-page edit read 6,818 against 39,212 fresh. This includes
the directory and excludes the common footprint. The original
88,809 geometry bytes peaked at 177,618 and 104,454 respectively.
The snapshot covers typed geometry buffers. It excludes the encoded
cache, decompression scratch and GPU allocations. The single elapsed
sample includes a test gate and does not qualify frame time.
