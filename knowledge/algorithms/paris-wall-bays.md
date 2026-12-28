---
type: Algorithm
title: Fitted bays on municipal walls
description: Shade illustrative windows on indexed wall panels without changing their triangle order.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-finish.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, geometry]
sources:
  - id: relief
    title: Grenelle geometric frontage
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/riverfront.py
  - id: boot
    title: Skyline page comparison
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-skyline.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-19T01:30:45Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The [skyline](../modules/paris-skyline.md) stores indexed shells.
One shared vertex can belong to a roof and two different walls.

# Idea

Borrow panel proportions from the geometric frontage[^relief].
Interpolate whole bay and floor counts in the existing Lambert draw.

# Method

Look for successive triangles ABC and BDC within each building.
Require A and B at the base, C and D vertically above them, equal
top elevations and dimensions of at least 2.1 m by 8 m. Duplicate
four corners. Round width divided by 3.05 m and height divided by
3.2 m to integer counts. Interpolate the coordinates and a positive
building seed. Reserve zero seed for plain faces. Shade panes, bars,
trim and courses using screen derivatives. Fade to a mean tint
when a pixel spans much of a bay.

# Invariants

Keep every indexed position, triangle order and source range.
Do not modify contact shapes or published pages. Use unnormalised
byte triples through 255 and unsigned shorts for a wider page.
Skip panels beyond 65,535 rows or columns.

# Cost

Four additional positions per fitted wall and three or six bytes
per resulting vertex. Index width can grow when a page exceeds
the unsigned short limit. The shader adds fragment work.

# Failure modes

Window placement and colours are illustrative. No shared wall
rejection, depth relief, real shop mapping or night lighting.
Different triangulations can leave undecorated walls.

# Alternatives

D-294 generates projecting cornices and physical window trim for
the detailed visit. Textured facades would require mapped sources.

# Oracle

The page check[^boot] compares every indexed position and verifies
eviction, re-entry and the width transition. Use
`OSAGE_CITY_FACADES=1` with the [live check](../modules/paris-city-live.md)
to compare the plain shader, wider attribute and restored frame
under the same eye with frozen reflections.

# Reuse

Select `facades=bays` on city.html for replay or live mode.

[^relief]: The detailed visit also filters exposed edges.
[^boot]: Run test_city_skyline with OSAGE_SKYLINE_VISIT set to the pilot.
