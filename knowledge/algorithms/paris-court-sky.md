---
type: Algorithm
title: Grenelle courtyard sky visibility
description: Bake a diffuse horizon map from the roof opening above the municipal courtyard.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_inventory.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, lighting]
sources:
  - id: shader
    title: Municipal passage lighting
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-passage-light.mjs
  - id: check
    title: Inventory horizon checks
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/test_city_inventory.py
generated: { by: "OpenAI/Codex", at: "2026-12-19T03:05:49Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The municipal sun reaches the paving of a deep courtyard through
the surrounding walls. An inward corner also hides part of the sky.

# Idea

Use the first wall in each horizontal direction to bound a sector
of visible sky. Average its projected solid angle before streaming
the [courtyard](paris-city-courtyard.md).

# Method

Cancel the opposite directed edges of level roof triangles.
Select the unique boundary loop matching the authored area within
0.02 square metres. Test each cell centre for inclusion by crossing
parity. Cast 128 evenly spaced horizontal rays. For the first wall
at distance r and roof height H above the paving, integrate the
cosine-weighted hemisphere from vertical to atan(r/H). The sector
fraction is r²/(r² + H²). Average these fractions.

The shader[^shader] rejects direct sun when the horizontal ray
displacement at roof height exceeds the opening diameter. Apply
the sky fraction to indirect diffuse light. Reuse the [mixed
enclosure](paris-city-passage-light.md) for a reflected share of
the original lit result, with illustrative reflectance 0.55 and
opening share equal to area divided by twice area plus wall area.

D-726 extends the conservative shadow bound to the skyline batch
containing this building and the trim. Divide the diameter of the
opening by the horizontal displacement per metre of sun elevation.
Subtract that distance from the roof height to get the upper bound
of the fully occluded zone. Blend smoothly from the reflected term
at floor height back to the existing shading at this bound. This
height ramp is illustrative. The aperture test only proves direct
occlusion below the bound.

# Invariants

Encode the fraction times 2,540 in codes 0 through 50. Reserve
255 for exterior points and fade at the boundary under bilinear
filtering. Keep a two-cell exterior border for clamped lookups.
Extend the last covered texels by one cell before filtering to
avoid light leaks along walls. Overlap the paving response with
the covered light field at the oblique exit.
Old inventories without this field retain their original lighting.

# Cost

The inventory embeds 5,464 base64 characters. The live renderer
uses a 4,096-byte R8 tile and a bilinear sample on paving.
The cooker tests every boundary segment for each ray. Two cloned
materials share the same texture and add one sample on their
batches, including other buildings in the same skyline page. Abort
disposes both clones.

# Failure modes

Only level roofs, vertical walls and the deep pilot well are
supported. The passage mouth, neighbouring buildings and local
reflection detail are omitted. Upper walls and window assemblies
above the shadow bound retain their previous lighting. The wall
response omits the directional sky term.

# Alternatives

The [edge integral](paris-passage-skin.md) integrates a convex
opening directly. Using the full outline here would include sky
behind a re-entrant wall.

# Oracle

Compare the angular approximation against the independent polygon
integral[^check] for a rectangle at three heights within 0.001.
Check that a hidden wing of an L-shaped opening reduces the result.
Toggle the field at fixed exposure at the street, passage and court
stations with the same draw and triangle counts. Toggle the wall
correction separately on inventories containing the roof height.

# Reuse

Run `python3 -m unittest test_city_inventory.Inventory.test_sky`
in the Paris world. Cook with `--courtyard` and add a fresh PNG path
in `OSAGE_CITY_SKY_CAPTURE` to the municipal eye walk check.

[^shader]: The paving material consumes the inventory field.
[^check]: Synthetic controls use the same angular resolution as the cooker.
