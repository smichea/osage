---
type: Module
title: Streamed bridge materials
description: Attach three verified asphalt maps and a painted iron material for the lifetime of the bridge page.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-finish.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, rendering, materials]
sources:
  - id: finish
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/bundle-asphalt.py
    title: Grenelle road map preparation
  - id: check
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-finish.mjs
    title: Bridge activation and eviction test
generated: { by: "OpenAI/Codex", at: "2026-12-20T01:24:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Give the [city replay](paris-city-replay.md) visible asphalt grain and
painted steel on the mapped bridge without fetching a complete visit.

# Concepts

The optional inventory field asphalt contains the three road roles
of the [Grenelle finish](grenelle-road-finish.md). The common cooker[^finish]
checks the local Poly Haven CC0 sources and produces identical 1K JPEGs.

# Architecture

The host registers exactly the three named objects by digest.
The replay imports the finish when the bridge loads. Verify each
object's size and digest before decoding. Project local X and negative
Z at a four-metre repeat. Use sRGB colour, a linear tangent normal
at scale 0.68 and the green channel of the packed map for roughness.
The rail and two iron spans use dielectric paint with the original
vertex colours and 0.48 roughness. The last two spans keep their
stone and marking colours. The same indices feed the optional
[fixed shadow](../algorithms/paris-bridge-shadow.md).

# Interfaces

Add `--asphalt` to the inventory cook. For a material edit with
a pinned inventory in OUT, run from worlds/ville-paris

```sh
python3 city_inventory.py "$VISIT" "$OUT" --refresh-asphalt "$INVENTORY" --albedo-q 5
```

The [conversion cache](../algorithms/paris-finish-cache.md) warms
on a full asphalt cook or first refresh. The example changes only
the colour JPEG quantizer. Omit the option for the original 3.
Use the printed inventory path for the next load.
The [skyline loader](paris-skyline.md)
accepts an optional bridgeFinish callback and retains its disposal
function and byte estimate with the mesh. The caller supplies the
renderer anisotropy limit and a verified object reader.

D-677 supports `?bridge-finish=albedo` on the same inventory.
Follow the [native quality ladder](../techniques/frame-pacing.md)
by retaining the colour map and leaving out normal and roughness
before any requests. The material and anisotropy settings stay the
same. Use `OSAGE_BRIDGE_ALBEDO=1` for the grid browser checker.
The lifetime test exercises both budgets. The colour-only variant
closes four bitmaps and disposes six graphics resources across
failed activation, cancellation and two successful activations.

# Invariants

All selected roles must load before committing the bridge.
For live inventories with Passy, [both road pages](../algorithms/passy-aggregate.md)
share one roadAlbedo texture. Only the last owner closes its bitmap.
The [concrete colour](../algorithms/passy-paving.md) uses a second
pool with the same linear filtering and sRGB decode. It belongs to
the bound visit. Both the avenue and the frontage hold a reference. On failure
or cancellation release already decoded maps. Eviction releases
the two owned materials and selected textures and closes their bitmaps.
Leave the caller's crossing material intact. No contact or trace changes.

# Knowledge

The [bridge colour comparison](../oracles/paris-road-codecs.md)
uses the initial live camera with the full and colour-only finishes.
All three smaller encodings exceeded the near-field error budget.

Set `OSAGE_ASPHALT_INVENTORY` to the default quantizer digest-named inventory
and `OSAGE_SKYLINE_VISIT` to its matching visit manifest. Run
`python3 -m unittest test_city_inventory.Inventory.test_asphalt`
from worlds/ville-paris. Compare all three objects with the detailed
Passy bundle. The lifetime test[^check] uses fake bitmap handles
to exercise an invalid size, interrupted decode, eviction and
re-entry. Eight bitmaps close and ten GPU resource disposals fire.
The [browser comparison](paris-city-replay.md) uses real JPEG
decoding and checks for exactly three material reads across four runs at full detail.

# Reuse

In the D-676 replay the three maps add 1,751,066 transfer bytes.
Decoded base levels are estimated at 12 MiB before mipmaps.
UVs add 30,264 bytes. The first shadowed frame submits 21 calls
instead of 17 and retains the same triangle count.

# Limits

The grouping assumes the pilot's six primitive ranges. XZ projection
can stretch on vertical slab edges. Paint roughness is illustrative.
The byte estimate excludes GPU overhead and compressed image buffers.

[^finish]: [Local asphalt cooker](https://github.com/smichea/osage/blob/main/worlds/ville-paris/bundle-asphalt.py).
[^check]: [Bridge material lifetime](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-finish.mjs).
