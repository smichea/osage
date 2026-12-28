---
type: Algorithm
title: Paris courtyard page
description: Stream the authored Grenelle passage and courtyard fittings beside the mapped municipal building.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_inventory.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, rendering]
sources:
  - id: generator
    title: Authored court materials and fittings
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/courtyard_dressing.py
  - id: client
    title: Three.js municipal reader
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-skyline.mjs
  - id: oracle
    title: Page residence and texture check
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-courtyard.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-19T03:16:23Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The skyline carries the opening in the mapped building but loses
the separately authored passage, floor and window assemblies[^generator].

# Idea

Use the [crossing reader](../modules/paris-city-crossing.md) and
one optional inventory page. Keep the four nodes together across
their two occupied cells. The moving door stays with the
[live camera](../modules/paris-city-live.md).

# Method

Apply the placed visual transforms, project into local Lambert
coordinates and retain indexed triangles with the original UV seams.
Decode the two pinned PNGs to opaque RGBA8 using ImageMagick.
The client[^client] builds one mesh with repeating sRGB textures
for the paving and lining, then a shared vertex-colour trim group.

The optional [courtyard sky field](paris-court-sky.md) in the
inventory controls live paving illumination beyond the passage.
It adds a separate 4 KiB texture when the sun is occluded.

## Casement depth

D-728 adapts the [Passy shop planes](passy-shops.md) to residential
glazing. The pinned glass palette identifies the casement boxes.
The fifth quad faces the court. Encode signed horizontal distance
in the existing U coordinate and height above the lower edge plus
twice the one-based pane number in V. All other trim retains zero
coordinates. The reader expects 0.806 by 1.18 metre panes.

On shaded courtyard inventories the [lighting shader](paris-court-sky.md)
projects the incident ray onto linen at 16 cm and a framed print
at 2.7 m. Intersect the surrounding box to stop the rear projection
at the side walls, floor or ceiling. Preserve the authored opaque
depth, grazing tint and frame occlusion. Fade with screen derivatives
between 35 and 100 mm per pixel. The pane number varies the fabric
opening and paint. These illustrative rooms have no traversable volume.

## Opposite-wall reflections

D-729 reuses the [Passy mirror](passy-shop-mirror.md) approach.
The inventory carries the ten roof vertices in municipal coordinates.
Subtract the [sky field](paris-court-sky.md) origin before uploading
the edge records. Reflect the incident view direction around the
glass normal. In plan view intersect each finite segment and keep
the nearest positive distance above 1 mm. Reject hits below the
paving or above the roof. Evaluate an approximate plaster, shutter,
mullion and glass colour at the hit, using the original 3.12 m storey
and bay spacing. Blend with a Schlick term with 0.04 reflectance
at normal incidence. The proxy uses a smooth height gradient.
Earlier inventories without the loop retain the D-728 room.

# Invariants

Check the visit, building identity and compressed digest. Both maps
have 256 by 256 texels. Each textured vertex has one UV pair.
The atlas owns the maps and cloned materials. The caller owns the
base material.

# Cost

The D-711 visit adds 270,898 compressed bytes and 1,657,580 bytes
of geometry and base texture buffers. The 16,178 triangles use
three draw groups per view. Reusing the two trim UV components
adds no attribute or texture. The additional fragment arithmetic
has no measured device time. Reflection adds ten segment tests
per nearby visible pane fragment, ten four-float uniforms and two
scalars. The loop added 404 bytes to the pilot inventory header. Mipmaps and transient copies cost extra.

# Failure modes

The page requires the dressed Grenelle variant. Synthetic masonry
and casements are illustrative. The reflection proxy ignores the
passage cut, flowers, moving objects and recursive reflections.
No new collision data is generated.

# Alternatives

Loading the whole 9,152,960-byte visual GLB would duplicate the
skyline. Embedding the PNGs in the page used 333,665 bytes and
required a decoder in the Node reader.

# Oracle

The reader check[^oracle] compares texture digests, group counts,
buffer deltas and disposal after retreat. The browser test hides the
entire page and counts changed pixels with the real panel in both
poses. Require at least 1,000 more changed pixels when open.

Check both triangles of each of the 42 outward quads against
their winding and reject an altered pane height. In the D-728
eye walk, disabling the decor changed 11,309 pixels by more than
three green codes in the court. Collapsing both depths changed
16,949 against the projected version. The original glazing control
changed no pixels above that threshold on the street or in the
bottom 12 percent of the court frame.

For D-729, compare 192 shader ray distances with independent
Three.js triangle intersections for the same loop. One ray crosses
multiple walls. The maximum absolute error including readback was
0.123 mm rounded up. Switching off reflection changed 15,986
pixels by at least two green codes in the court frame and zero
on the street and bottom paving strip.

# Reuse

From worlds/ville-paris run `OSAGE_COURTYARD_VISIT="$MANIFEST" python3 -m unittest test_city_inventory.Inventory.test_courtyard`.
Add `--courtyard` to the D-711 inventory command and set
`OSAGE_CITY_COURTYARD=1` on its two-member browser check.
Set `OSAGE_CITY_EYE_WALK=1` and give `OSAGE_CITY_SKY_CAPTURE`
a fresh PNG path to exercise the room and reflection controls.

[^generator]: The detailed visit generates the two original finishes.
[^client]: The skyline loader reads and releases the page.
[^oracle]: The Node check also rejects mixed visits and incomplete UVs.
