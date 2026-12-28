---
type: Algorithm
title: Paris bank colour pages
description: Preserve vertex gradients and vertical faces with selective whole-object delivery.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_crossing.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, geometry]
sources:
  - id: attributes
    title: Page attribute decoding
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/cook-pages.py
  - id: client
    title: Three.js crossing reader
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-skyline.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-18T15:58:53Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A single riverbank transfer includes island details even at the Eiffel
view. Horizontal clipping can erase vertical faces. Some faces have
different colours at different corners.

# Idea

Transfer each named object separately. Index its corners by position
and palette entry, retaining UVs on textured rows. Leave the existing water and bridge rows intact.

# Method

Read the placed GLB primitives with the shared decoder.[^attributes]
Normalize integer channels by their maximum value. Multiply linear
vertex RGB by the base colour factor, defaulting each missing input to
white. Reject translucent inputs. In each primitive, assign palette
indices in first-use order. Round positions to eight decimals in metres.
The client reconstructs indexed attributes relative to the centre of
the object's bounds and retains the source name.[^client]

# Invariants

The six objects belong to the same pinned visit. The client checks
palette references, bounds, counts, object identity and page digests.
Each selected mesh is marked illustrative. Neither the quay node name
nor its position qualifies it for contact or surveyed surface coverage.

# Cost

In D-552 the six compressed pages use 207,562 bytes versus 206,885 for a single
compressed array. The directory grows from 3,433 to 5,206 bytes.
A point window at local XZ (1500, −1200) selects two bank pages
totalling 2,230 payload bytes. The entire island costs 164,842 bytes
when its bounds intersect the window.

# Failure modes

A large rectangular bound can select an invisible object. The original version two pass omits one base colour texture on
Grenelle riverbank primitive 5. The directory records the omission.
[Version three](paris-bank-texture.md) retains that map and its UVs. No lighting or frame budget is
certified by the geometry comparison.

# Alternatives

[Clipped water pages](paris-river-pages.md) conserve projected area.
The whole-object approach retains vertical walls and costs more near
the island. A flat face colour would discard gradients on 360 faces.

# Oracle

Run the [crossing tests](../modules/paris-city-crossing.md). The small
fixture includes vertical faces, colour gradients and a damaged page.
The pilot compares all 13,081 triangles in order with the decoded
source, validates float colours, then changes windows and returns.
Maximum client position error across the crossing was under 0.031 mm.

# Reuse

The optional `city_inventory.py --passy-shore` cook adds the [archived Passy shoreline](paris-passy-shore.md) to the illustrative bank page of the pinned pilot. The original GLB and collision scene stay unchanged.

Apply only to opaque coarse meshes whose source identity and visual
role are known. Use the [inventory](paris-city-inventory.md) to check
projected cell membership independently of page selection.

[^attributes]: The cooker validates normalized integer and float channels.
[^client]: The skyline loader stages verified pages before replacing a view.
