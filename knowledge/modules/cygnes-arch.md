---
type: Module
title: Cygnes masonry arch
description: Fit paired stone portals under the metro deck and publish four pedestrian barriers.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/cygnes_arch.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, geometry]
sources:
  - id: view
    resource: https://www.siegeavecvue.eu/paris-in-a-day/
    title: Paris in a day, view up the stairs
  - id: history
    resource: https://paris-promeneurs.com/le-pont-de-bir-hakeim/
    title: Paris Promeneurs, Le pont de Bir-Hakeim
  - id: inscription
    resource: https://anosgrandshommes.musee-orsay.fr/index.php/Detail/objects/33359
    title: Musée d’Orsay, Pont de Bir-Hakeim, Électricité et Commerce
generated: { by: "OpenAI/Codex", at: "2026-12-17T21:30:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Replace the central repeated iron frames in the [island view](grenelle-cygnes-access.md)
with a masonry opening over the [stairs](../algorithms/cygnes-stairs.md).
The stair photograph[^view] and bridge description[^history] guide
the silhouette. The museum catalogue[^inscription] gives the
name and dates. Use the shop lettering approach with a single
canvas texture on the island-facing frieze. Dimensions are fitted to the Osage fixture.

# Concepts

Compare the local Three.js r187 ExtrudeGeometry implementation,
which samples and triangulates bevelled contours, with the existing
cygnes_access.py quad extrusion. A monolithic extrusion needs
separate decoration and contact. For the two repeated elevations,
sample the inner and outer ellipses at the same angles. Extrude
individual wedge stones and use the same rectangular pier sections
for visible geometry and [street barriers](paris-street-barriers.md).
Target one added material batch, a clear walking route, unchanged
road and rail supports and less than 5 cm disagreement at the piers.

# Architecture

Pin the D-373 finished manifest. Fit the portal centre to the two
landing posts, replace the central Y frames, and retain the original
ironwork outside the opening. Use local coordinates along the deck,
above the road and towards the island. Rebind the visual, contact,
route, bollard and walk header.

# Interfaces

cygnes_arch.py accepts the source manifest and a fresh output directory.

# Invariants

Keep the original grid samples, guest entrance, patrols, kerbs,
shop barriers, stairs and railway envelope. Leave a passage under
the tracks between the portal faces.

# Knowledge

See the [arch trial](../oracles/grenelle-route-geometry.md#island-arch)
for browser, grid and visual checks.

# Reuse

Only the pinned island variant has the expected pier ranges.

# Limits

The sculpted figures and surveyed masonry are absent. Lettering uses a local serif face and a single line.
Walkers use four footprints on the server. With --visit-road-vehicle,
the chassis meets the [fixed arch mesh](../oracles/grenelle-road-braking.md#island-arch)
and the wheels remain on the road. The static preview runs without
the regional vehicle server.

[^view]: [Paris in a day](https://www.siegeavecvue.eu/paris-in-a-day/).
[^history]: [Le pont de Bir-Hakeim](https://paris-promeneurs.com/le-pont-de-bir-hakeim/).

[^inscription]: Musée d’Orsay, [Pont de Bir-Hakeim, Électricité et Commerce](https://anosgrandshommes.musee-orsay.fr/index.php/Detail/objects/33359).
