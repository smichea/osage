---
type: Algorithm
title: Shared visibility tiles
description: Store identical RG8 neighbourhoods once while preserving bilinear samples across page boundaries.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/box-pages.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, web, lighting, textures, memory]
sources:
  - id: alias
    title: libGDX TexturePacker aliases and duplicate padding
    resource: https://libgdx.com/wiki/tools/texture-packer
  - id: filter
    title: Albert Julian Mayer, Virtual Texturing, 2010, page 63
    resource: https://www.cg.tuwien.ac.at/research/publications/2010/Mayer-2010-VT/Mayer-2010-VT-Thesis.pdf
  - id: lookup
    title: Sean Barrett, Sparse Virtual Textures
    resource: https://silverspaceship.com/src/svt/
  - id: shader
    title: WebGL 2 visibility sampling
    resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/box-layer.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-21T13:11:09Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A [visibility atlas](box-visibility.md) can contain hundreds of
thousands of identical texels. Large floor charts are mostly open.
A small number of fine shadows prevent reducing their resolution.
Sharing only identical faces[^alias] misses much of this repetition.

# Idea

Assign each bilinear footprint to the tile containing its lower
integer sample. Store a positive neighbour on each axis, including
the far corner, to complete every footprint[^filter]. Share
identical padded tiles through an address table[^lookup]. Keep
the table and all tile data resident in a single RG8 texture.

# Method

1. Choose a tile side s of 4, 8 or 16. Enumerate origins on a
   regular grid in the dense image, including chart rims. Copy
   (s+1)² samples per tile. Repeat the last valid texel when
   extending beyond the atlas. Use the actual neighbour at
   internal tile boundaries.
2. Hash each tile into one of 65,536 buckets. Compare every
   channel of every sample against representatives in that
   bucket before sharing. Add a representative on a miss.
   Record the representative index per tile in source order.
3. Reserve the first ceil(height/s) rows for addresses.
   Enumerate physical column counts up to 256, fitting the table
   width and at most 256 data rows of tiles. Include the last
   partial row and unused columns in the allocation. Retain the
   smallest size below the dense byte count within 4096². Fall
   back to the original packet if no smaller layout fits.
4. Write the physical column and row as two bytes in each table
   entry. Follow the table with the distinct tiles. Keep the
   original atlas dimensions for the face coordinates.
5. In the fragment shader[^shader] convert normalised coordinates
   to dense sample coordinates by multiplying by the original
   dimensions and subtracting one half. Clamp to valid centres.
   For a position p use cell floor(p/s) for the unfiltered table
   lookup. Recover integer coordinates by rounding the two
   normalised bytes times 255.
6. In physical texels the lookup position is the origin of the
   data region plus (s+1) times the stored coordinates plus
   p − s × cell plus one half. Divide by the physical size and
   sample with ordinary bilinear filtering. The last sample
   before an edge interpolates towards the first sample across
   it. The next tile owns the same sample on the other side.

# Invariants

Every addressed neighbour equals its dense counterpart. A hash
collision alone cannot alias tiles. Page size has no influence on
the material grain, camera, receiver coordinates or ray samples.
No indirection data occupies a separate texture. The dense and
paged shader variants have distinct program cache keys.

# Cost

With N logical tiles and U unique tiles the useful data and
addresses occupy 2 × (N + U × (s+1)²) bytes before packing slack.
The worker also holds the dense bake, a 16-bit index per logical
tile, a 256 KiB bucket table and two four-byte arrays for source
offsets and links bounded by the maximum candidate count.
At draw time the extra cost is a dependent table read and address
arithmetic. Worst-case comparisons grow quadratically for a
concentration of different tiles in one bucket.

# Failure modes

The dense bake must fit first. A small or noisy input can see
no reduction after paying the search cost. The single-level
border rule assumes a bilinear sampler without mipmaps or
anisotropy. Coordinate arithmetic can introduce small rounding
differences in the framebuffer. Test both code paths separately
on each GPU family.

# Alternatives

A lower density can fit the same limit without indirection.
Aliasing whole faces needs no extra shader work. A symmetric
one-texel rim on every side also supports bilinear interpolation
when the tile is chosen by its nearest centre. Compare these
options at the same ray counts and material resolutions.

# Oracle

Use the [surface oracle](../oracles/surface-budgets.md) to
compare every stored footprint with the original, including
partial last tiles, chart borders and the far diagonal. Check
both camera endpoints against dense and lower-density controls.
Measure both the representation alone and the combined pool
during travel. See the [comparison](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#sharing-visibility-and-material-memory-d-1050-to-d-1052).

# Reuse

Pass `pageSize` to `prepareBoxLight`. Omit it for dense
storage. The layer reports its actual byte count. Use
`pool.pin(layer.map)` on a [surface stream](surface-stream.md)
before drawing. Apply only once the handle exposes the map.
Call `syncSurfaces()` after rebinding standard procedural
textures to the source materials. Dispose the layer before
closing the pool. For [asynchronous entry](box-entry.md),
pass the same `pageSize` in the bake options to `streamBoxLight`.
The stream pins the stored pages once and waits for admission.
[Integer face coordinates](box-charts.md) use the dimensions
of the original dense atlas before the page lookup.

[^alias]: Pixel equality for repeated regions.
[^filter]: Neighbouring samples at a virtual tile boundary.
[^lookup]: An address table maps logical tiles to physical locations.
[^shader]: The WebGL adapter handles both layouts.
