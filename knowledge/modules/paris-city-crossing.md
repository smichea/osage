---
type: Module
title: Paris crossing pages
description: Load the placed Seine and Bir-Hakeim geometry alongside the skyline.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_crossing.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, geometry]
sources:
  - id: clip
    title: District triangle clipper
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/cook-pages.py
  - id: client
    title: Moving skyline windows
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-skyline.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-19T04:31:25Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Stream a visual representation of Bir-Hakeim and the Seine from the pinned local visit while the camera moves.

# Concepts

The source water polygon includes the islands as holes. The crossing is a metric fixture on the mapped bridge. Its road, railway and viaduct share a page.

# Architecture

The default cooker transforms four placed GLB nodes into the same local Lambert-93 frame as the skyline. It clips the water[^clip] and records actual bounds and SHA-256 per compressed object. The client[^client] builds indexed meshes with opaque linear RGB colours and source ranges.

# Interfaces

The optional Passy layer uses the same palette encoding for the
avenue and blocks. Keep the two separate from the bridge so a walk
without Passy retains the existing bridge payload. See the
[Passy check](../oracles/paris-city-passy.md) for the daylight
shop display and the two [stop figures](../algorithms/passy-signals.md).
The figures default to stop. The optional [live convoy](paris-city-live.md)
binds both to the same regional indication.

The optional `city_inventory.py --passy-shore` cook adds the [archived Passy shoreline](../algorithms/paris-passy-shore.md) to the illustrative bank page of the pinned pilot. The original GLB and collision scene stay unchanged.

From `worlds/ville-paris` with the same local visit manifest as the skyline, run

```sh
python3 city_crossing.py "$MANIFEST" "$OUTPUT"
OSAGE_SKYLINE_VISIT="$MANIFEST" python3 -m unittest test_city_crossing
```

Add `--banks` to publish a directory with [six additional visual objects](../algorithms/paris-bank-pages.md). These are the Grenelle bank and riverbank, the quay, the Eiffel and Passy banks and the Cygnes island. Use `--eiffel` for version four with the banks and [illustrative tower](../algorithms/paris-landmark-stream.md). This is the inventory default and leaves 78 other placed nodes out. The loader accepts versions one through four. With banks alone, when the source includes the
[Grenelle masonry](../algorithms/paris-bank-texture.md), the cooker writes
version three. The loader owns and releases its textured material clone
and map. It keeps the caller's material for the other ranges.

Pass the root digest as `crossing`, a byte reader as `readCrossing` and an unlit material with vertex colours enabled as `crossingMaterial` to the [skyline loader](paris-skyline.md). The caller owns the material.

The inventory can also reference a [courtyard page](../algorithms/paris-city-courtyard.md) through the crossing reader. Its separate descriptor leaves the crossing directory version unchanged.

# Invariants

Check the visit identity, page width, horizontal and vertical frames before loading geometry. A failed transfer preserves the last complete selection. Only water can occur under multiple owners.

# Knowledge

[River page clipping](../algorithms/paris-river-pages.md) gives the comparison with whole-feature transfer.

# Reuse

The synthetic crossing test needs Node and Three.js. The original Passy test verifies the 674 source water triangles, all 5,358 bridge triangles and the three bridge node identities. Version one excludes 85 placed nodes. Versions two and three exclude 79 and add 13,081 triangles.

The inventory test checks the actual placement list for the supplied
scene and compares exported bridge triangles per object with the
original index streams. The connected D-709 scene contains 88
placements. The landmark inventory exports 11 identities and excludes
77. Its road, rail and viaduct contribute 301, 84 and 5,270 triangles
respectively. The original fixture retains its own fixed counts.

# Limits

The selected water mesh represents a visual level. The bridge preserves the authored deck geometry. Neither supplies measured ground, collision or navigation data. The texture comparison covers one software WebGL view. Lighting and frame budgets remain unqualified.

[^clip]: The existing half-plane routine clips interpolated world positions.
[^client]: The moving window loader stages all requested layers before committing.
