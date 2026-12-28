---
type: Algorithm
title: Seeded material previews
description: Cover a room with a provisional tint and a small shared atlas while exact material mips are still arriving.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/surface-preview.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [materials, procedural, textures, rendering, lod, memory]
sources:
  - id: design
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1055--cover-a-cold-room-with-one-bounded-texture-preview
    title: Cold rooms and one bounded preview
  - id: samples
    resource: https://pbr-book.org/3ed-2018/Sampling_and_Reconstruction/Stratified_Sampling
    title: Stratified and Latin hypercube sampling
  - id: wrapping
    resource: https://0fps.net/2013/07/09/texture-atlases-wrapping-and-mip-mapping/
    title: Texture atlases, wrapping and mip mapping
  - id: transfer
    resource: https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Transferable_objects
    title: Transferable objects
generated: { by: "OpenAI/Codex", at: "2026-12-26T01:32:36Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A newly visible room can have twelve unrelated finishes. Even
with enough memory, uploading one texture per step leaves most
objects without their material for several draws. Preparing
all exact 64² bases on the drawing thread delays the first draw.

# Idea

Show a tint derived from the room and material first. Spend a
single upload on low frequencies for every finish[^design].
Continue the [normal stream](surface-stream.md) independently.
Keep a strict separation between approximations and the exact
[seeded pyramid](surface-pyramid.md).

# Method

Group finishes by version, room, material and surface number.
With background preparation, estimate two colour components
and scalar roughness from room warmth and wear. The coefficients
come from fitting the means of rooms 256 through 319. For the
neutral aggregate use the design means of 158.5 for both
components and 207 for roughness. Use the original
[colour decoder](surface-plane.md) throughout.

For a preview width of 8 or 16, a cell covers 8² or 4² parent
texels. Visit one texel centre per parent row and column using
a fixed permutation[^samples]. Keep the 64² parent's pitch so
joints and oxide boundaries retain their original widths.
Average the two stored components per cell, and all samples
for tint and roughness. The preview has no bump map.

Pack the cells in a rectangular grid of tiles with a one-texel
border repeating the opposite edges and corners. In the shader
measure the footprint before wrapping UV0[^wrapping]. Mix the
bilinear lookup towards the measured tint between one and two
preview texels per pixel. Use a single unmipped RG8 map.
When the exact base arrives, the renderer samples the regular
texture and later adds detail using its normal mip transitions.

# Invariants

A background preview reserves its storage before transferring
the empty buffer to the existing serial worker[^transfer]. One
packet returns the bytes and three scalars per finish. A stale
reply cannot restore a released preview. All users of a finish
share a slot. The preview never supplies a parent to the worker.

After eviction, Three.js r187 can reuse the previous shader
program with the most recently compiled uniform dictionary.
Keep the preview bindings in both dictionaries. Only the
fallback shader declares the sampler. Resolve the map through
its reservation, including after disposal.

# Cost

For a tile width of `s` use `64 × s` recipe evaluations per
finish. Multiply the grid area including unused cells by
`2 × (s + 2)²` for the texture bytes. Twelve tiles need 2,400
or 7,776 bytes, plus 144 bytes in the worker's mean array.
The pool counts the whole map while the room is present.

# Failure modes

A busy worker delays the preview. It also delays the first
exact base when preparing previews. On failure retain the tint
and let regular requests proceed. The estimate can miss a knot
or a small paint chip. An oversized reservation can reduce
the eventual resolution. A differing UV transform, non-opaque
material or unrelated custom shader needs another integration.

# Alternatives

One average per finish needs no texture. Exact area mips need
the full base. Computing small tiles directly before the scene
is shown avoids waiting for the worker. Doing it during entry
can stall the drawing thread.

# Oracle

[Surface budgets](../oracles/surface-budgets.md) compares first
draws, all twelve base arrivals, final resolution and eviction
under two byte limits. It checks captures and payloads separately.

# Reuse

Call `surfacePreview(recipes,{size:8,maxBytes,background:true})`.
Give the result to `useSurfacePlane(material,recipe,detailed,preview)`
before creating light variants. Call `preview.pin(pool,minFreeBytes)`
once before requesting the finishes. Use the slot returned by
`preview.get(recipe)` for the provisional roughness in byte units.
On a pool change, bind the current maps and update roughness.
Dispose the preview when leaving the room. Omit `background`
for synchronous preparation outside a critical frame.

[^design]: [Cold entry controls](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1055--cover-a-cold-room-with-one-bounded-texture-preview).
[^samples]: [PBRT sampling methods](https://pbr-book.org/3ed-2018/Sampling_and_Reconstruction/Stratified_Sampling).
[^wrapping]: [Atlas filtering and wrapping](https://0fps.net/2013/07/09/texture-atlases-wrapping-and-mip-mapping/).
[^transfer]: [Web worker transfers](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Transferable_objects).
