---
type: Algorithm
title: Continuous municipal pavement at Passy
description: Share a verified concrete colour, paving joints and regional drying across the avenue and the last 1.4 metres at the shops.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy-weather.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, materials]
sources:
  - id: concrete
    resource: https://polyhaven.com/a/concrete_floor_02
    title: Concrete Floor 02 by Rob Tuytel
  - id: street
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy_blocks.py
    title: Illustrative frontage cook
generated: { by: "OpenAI/Codex", at: "2026-12-20T01:30:27Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The [avenue](../modules/grenelle-passy.md) stops 1.4 m from the
shops. A separate batch[^street] owns the rest of the walk. Texture
coordinates relative to each page would jump before the doorway.

# Idea

Project the [detailed street](../modules/grenelle-road-finish.md#passy-mixed-street-comparison)
concrete[^concrete] in the same world frame on both sides. Share
one page pool as for [road colour](passy-aggregate.md).

# Method

After binding the visit to the inventory, acquire walkAlbedo on
first Passy page demand. Verify the bytes through the visit reader,
decode the 1024-square image with vertical flip and sample as sRGB.
Use world X and negative Z divided by four. Select the two authored
walk colours, including the sloped inset. Compute derivatives before
the branch. Divide linear colour by the detailed finish's channel
means and retain half contrast.

Align the illustrative 0.92 × 0.56 m courses with the approximate
avenue axis. Stagger alternate rows by half a slab. Estimate joint
coverage by clipping its interval to the pixel footprint along each
axis. Fade joints at distance. Use a single wetness uniform for both
batches, reducing the diffuse colour by up to 37 percent.

# Invariants

A visit without walkAlbedo retains the original palette. Keep
the signal, asphalt and shop materials outside the colour mask.
Cancel a staged read on page withdrawal or visit termination.
Release the colour after the last borrower leaves.

# Cost

448,373 verified bytes in the D-752 visit, one 4 MiB base level
before mipmaps, one sample per pavement fragment and three varying
components. The colour adds no geometry or draws. The road and pavement can
both be resident.

# Failure modes

Joints follow one heading across bends. The wear and colour repeat.
The municipal material lacks the detailed normal and roughness
maps. The [rain projection](passy-rain-shadow.md) requires the block page.

# Alternatives

The complete six-map material supplies surface relief at greater
transfer and sampling cost. Independent page textures duplicate
storage and can disagree in phase.

# Oracle

The [pavement comparison](../oracles/paris-city-passy.md#pavement)
compares both pages against one uninterrupted plane. The atlas
test checks texture ownership and cancellation.

# Reuse

Revalidate the two palette entries, shared datum and projection
scale when changing the street cook.

[^concrete]: [Poly Haven Concrete Floor 02](https://polyhaven.com/a/concrete_floor_02).
[^street]: [Passy blocks](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy_blocks.py).
