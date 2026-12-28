---
type: Algorithm
title: Cygnes stone staircase
description: Fit level stone treads with straight edges to the two contact planes of the island access.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/cygnes-stairs.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, geometry]
sources:
  - id: view
    resource: https://danielclerc.fr/75_paris_pont_bir_hakeim.htm
    title: Daniel Clerc, Pont de Bir-Hakeim
  - id: city
    resource: https://www.paris.fr/pages/le-pont-bir-hakeim-retrouve-une-seconde-jeunesse-cet-ete-8169
    title: Ville de Paris, Retour sur l’histoire du pont Bir-Hakeim
generated: { by: "OpenAI/Codex", at: "2026-12-17T23:35:42Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The bridge photographs[^view]
show stairs facing the island. The D-375 scene has a smooth incline.
The municipal history[^city]
documents the masonry. Neither reference provides survey control
for this experimental fit.

# Idea

Compare the existing [Rapier uphill controller](cygnes-uphill.md)
and [kerb step](passy-kerb-step.md) against moving the visible
surface alone. Physical risers need new grid contacts and introduce
repeated camera acceleration. Retain the continuous collision planes.
A straight tread edge across the two planes can differ by 61 mm
between its ends and its crossing of the diagonal. A 24-rise
uniform fit adds up to 75 mm of quantisation error. Target less
than 90 mm total deviation, no additional draws and straight edges.

# Method

Use 32 equal rises. Interpolate one point on each side at the same
fraction down the incline. The two endpoints have equal support
height. Intersect their line with the diagonal in plan. Those three
samples contain both extrema because the support is piecewise
linear. Bisect on the fraction until the midpoint of the extreme
heights matches the middle of the riser. Add a narrow bevel before
each drop. Keep the two landings exactly at the published elevations.

# Invariants

Cover the original footprint, preserve the walls, path beyond the
incline and collision inputs, and share the [stone tile](cygnes-stone.md).

# Cost

One construction pass on visual load. No per-frame fitting.

# Failure modes

The smooth support can leave a rendered foot above or below a tread.
The step count and bevel are illustrative. No surveyed landing,
wheelchair access or regional foot placement is inferred. The local
[trailing walker](cygnes-legs.md) uses the lip endpoints to fit its legs.
Keep the start of each bevel alongside its lip so the district
renderer can bound contact shadows on the flat part of the tread.

# Alternatives

Following a contour exactly would bend each edge at the diagonal.
A single uncorrected interpolation leaves a larger height discrepancy.

# Oracle

The [stair trial](../oracles/grenelle-route-geometry.md#island-staircase)
checks the mesh against both collision planes.

# Reuse

Only the pinned [island access](../modules/grenelle-cygnes-access.md)
with a convex footprint and one diagonal is supported.

[^view]: Daniel Clerc, [Pont de Bir-Hakeim](https://danielclerc.fr/75_paris_pont_bir_hakeim.htm).
[^city]: Ville de Paris, [Retour sur l’histoire du pont Bir-Hakeim](https://www.paris.fr/pages/le-pont-bir-hakeim-retrouve-une-seconde-jeunesse-cet-ete-8169).
