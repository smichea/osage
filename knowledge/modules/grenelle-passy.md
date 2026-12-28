---
type: Module
title: Passy avenue
description: Sweep a street section along the mapped avenue du Président-Kennedy.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, geometry, rendering]
generated: { by: "OpenAI/Codex", at: "2026-12-17T01:50:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Give the Passy bank a visible street scale from the bridge and at eye level.

# Concepts

The [avenue trial](../oracles/grenelle-route-geometry.md#passy-avenue-trial-2026-12-17)
compares a fixed cross-section with miter joins. Project the five
connected road features once. At each bend divide the sum of the two
unit normals by one plus their dot product. The resulting vector
projects to one on either normal. Multiplying it by the requested
offset keeps both adjoining edges at the same perpendicular distance.

# Architecture

Interpolate between offset endpoints at each station. Split the surface
at paint boundaries, source points and curb ramps. Use the same accumulated
distance for the 3 m dashes every 8 m across feature boundaries. Lower the
curb to 15 mm over the road at the 4 m crossing. Add box lights and static
signals. Use one front-facing material with vertex colours to avoid casting
the road surface onto itself under the fixed sun.

The [S6 approach](../oracles/grenelle-route-geometry.md#s6-bridge-approach-trial-2026-12-17)
uses the farthest longitudinal vertex of the bridge collider. The first
ten metres rise from −1.14 m to the road and pavement heights. Match
the avenue cuts at stations 129–153 m. Open the near pavement between
135 and 147 m. Close both cut edges and omit the lamp at metre 142.
The linked control has no collision or traffic. The optional [street walk](grenelle-passy-access.md) adds pedestrian supports.

# Interfaces

Run passy.py on the [pedestrian link](grenelle-cygnes-access.md) manifest
and a fresh output directory. Supply both manifests to check-passy.py.
The [results](../oracles/grenelle-route-geometry.md#passy-avenue-results)
include the browser command.

# Invariants

Retain every input mesh, route coordinate, collision shape and grid.
Change only the visual binding in the route and contact records.
Keep the street on the bank and preserve the 7.2 m carriageway at bends.

# Knowledge

One additional draw covers 239 m. The bridge view mostly sees the poles.
Use the street camera to inspect paint, shadows and curb height.

# Reuse

The sweep assumes short offsets relative to bend radii and segment lengths.
Recheck intersections before applying it to sharper bends or other streets.

# Limits

Only the centreline and junction come from the map. The optional [blocks](grenelle-passy-blocks.md) supply illustrative frontages. The original visual street has no
traffic, walk support, surveyed elevations or connection
to the bridge deck. The [night preset](grenelle-passy-weather.md) lights the lenses. The signals do not switch.

## Rue des Eaux option

The [junction trial](../oracles/grenelle-route-geometry.md#rue-des-eaux-trial-2026-12-17)
rebuilds the avenue and the [blocks](grenelle-passy-blocks.md)
directly from the access manifest with passy_blocks.py --junction.
It removes the landward sidewalk for twelve metres and the edge line
for nine. Reuse every cut on the shared lip in reverse station order
across the side street. Carry each fraction along the flared road to
the six-metre section. Fan the two strips touching the zebra crossing
to match all paint cuts. Decode positions and require every internal
road edge to occur twice and the perimeter to form one loop.
The section assumes a near-orthogonal junction and a long first segment.
Recheck the footprint and lamps before adapting it to other crossings.

## Walking comparison

Reviewed 2026-12-17. [Rapier's controller](https://rapier.rs/docs/user_guides/javascript/character_controller/)
supports slope traversal, ground snap and optional autostep. The
[Cygnes link](grenelle-cygnes-access.md) moves an existing strip to
a dedicated support mesh. For the [S6 approach](../oracles/grenelle-route-geometry.md#s6-bridge-approach-results)
the finished street shaders depend on the original mesh names and
vertex order. Extract support triangles from those named batches and
reuse the ordinary capsule with its existing snap. Cross via the
lowered kerbs. Compare with the previous physical limit, require a
round trip with a finite neighbourhood in the server grid, test walls
and poles, and preserve the original S6 spawn and patrols.
