---
type: Module
title: Passy pedestrian crossing
description: Connect the S6 bridge deck to the avenue and the bookshops in the mixed street visit.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy_access.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, navigation, geometry]
generated: { by: "OpenAI/Codex", at: "2026-12-17T18:16:02Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Continue the courtyard excursion beyond the bridge turn, down the
avenue and across the marked crossing to the shopfronts.

# Concepts

The [comparison](grenelle-passy.md#walking-comparison) keeps the
existing browser capsule and quarter-metre server height grid. The
new trace uses the lowered kerbs on the avenue and changes sides
on the deck before the approach kerbs rise.

# Architecture

Pin the linked S6 manifest. Mark its two street batches with passyWalk
version 1. The contact exporter separates the horizontal and sloping
street faces from kerb sides and street furniture. It also recovers
the first pavement quad before each lot's first bay and closes the
front with a continuous vertical barrier. Share equal vertex positions
within each collision shape. Preserve visual vertex order for the
[materials](grenelle-passy-weather.md).

The route carries intermediate XZ targets in passy_walk_xz. The
courtyard guide visits them after the old Passy stop and retraces them
on return. Local replay can initialise the capsule in front of the
last bay using the final approach direction. Regional sessions always
retain the normal entrance.

The optional --island cook verifies the tagged scene against a
second pin, opens the [ramp](grenelle-cygnes-access.md) and checks
that all earlier contacts survive. It expands the grid once from
the linked source and includes the kerb and slide variants.
Between returning from the courtyard and heading for Passy, the
guide follows the existing island targets both ways. A local start
at islandPreviewStop enters the return leg at the foot of the ramp. The island link selects high sun and preserves the local manifest.

The slide variant samples [additional support](../oracles/grenelle-route-geometry.md#passy-wall-slide)
only during grid generation. Half a cell diagonal is 17.68 cm. At
wall contact, the 20 cm support disc ends 10 cm short of the wall.
A 7.68 cm strip covers cell centres beyond the wall that can be needed
for support. The vertical barrier still excludes the visitor centre.
The browser keeps its triangle mesh and retries one blocked sweep
along the wall with at most 0.2 mm of outward bias. Reuse this retry
for a vertical face of the [arch piers](cygnes-arch.md) and for street furniture when the contact witness
lies above the −0.5 m pavement. All kerb sides in this batch terminate
at or below that height. Accept the retry
only when grounded and better aligned with the user's input.

# Interfaces

[Build the visit and exercise the controls](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/courtyard-route.md#walk-to-the-passy-shops).
Use check-passy-access.mjs for the capsule and check-passy-start.mjs
for the keyboard and local start link.

The optional `--apron` cook includes tapered kerbs and extends the
terminal asphalt by 0.75 m along the first chord. It duplicates the
nine seam vertices and appends sixteen triangles to the same primitive
after the posts. The contact extractor treats the marked tail as paving.
Run `node visit/route/check-passy-apron.mjs "$TAPERED" "$APRON" "$TRACE"`
from worlds/ville-paris with the two manifests and Rust grid tracer.
The Three.js check substitutes textures and verifies the mesh binding,
original attribute prefixes and exact alignment with the new contacts.
It does not exercise shaders. D-633 changed 84 of 1,844,480 cells,
all previously empty and inside the extension. A probe 0.95 m beyond
the original edge remains unsupported. The addition is illustrative.

The optional [stitched deck](../algorithms/paris-deck-stitch.md) includes the apron, aligns shared road vertices and retains the original grid after comparing both rasters.

The `--terminals` cook includes stitching and the two remaining
illustrative cuts at nodes 6 and 24. They add 71 and 88 previously
empty cells on the original grid, 24 faces and 1,088 GLB bytes.
The packed grid grows by 768 bytes. Append the stitched and terminal
manifests, in that order, to the apron check. It tests original
heights, mesh correspondence, rectangle membership and rejection
0.95 m beyond each end. Node 6 also touches a second surveyed
link whose complete grade is still excluded.

# Invariants

Retain every old collision shape, the bridge start, patrols and
all finite grid samples. Allow holes to gain support in this variant.
Bind the new visual digest to route and contact and the contact digest
to the existing bollard. The original linked S6 remains available.

# Knowledge

[Round-trip checks](../oracles/grenelle-route-geometry.md#passy-pedestrian-crossing)
cover the bridge, the walk to the bookshop and the same way back.

# Reuse

The extraction assumes the S6 street layout, including the split at
the start of the post triangles and four-vertex frontage faces.

# Limits

The optional [server barriers](paris-street-barriers.md) cover the 19 lamp bases,
two signal posts and 12 façades. Kerbs retain grid height checks. No guard surrounds the outer limits of the street
fixture. The crossing has no traffic simulation and the shop doors
remain decorative. The same layout does not cover the island ramp.

## Server obstacle comparison

[Rapier shape casting](https://rapier.rs/docs/user_guides/javascript/scene_queries/)
sweeps the whole shape to first contact. The browser already has the
triangle scene. Marking server height cells empty would quantise a
12 cm signal post to at least 25 cm and discard valid ground. Instead
reuse the [finite panel sweep](../algorithms/hinged-door-contact.md)
at a fixed angle on the ground plane. Compare the stopping distance
against the browser at one lamp and one wall, and check passage along
the full trace. This targets smaller server/client discrepancies than
the height grid alone. It does not claim better general casting than Rapier.

## Kerb comparison

Reviewed 2026-12-17. [Rapier character autostep](https://rapier.rs/docs/user_guides/javascript/character_controller/)
requires prior floor contact, a height limit and enough landing width.
Compare the existing D-371 capsule and Rapier JS 0.12.0 autostep
(17 cm limit, 32 cm landing, fixed geometry) against the server
grid on the 15 cm Passy kerbs. The server interpolates cell heights
and admits steps up to 40 cm. The browser has the original edges and
needs to clear them with a 30 cm radius. Measure ascent and descent,
straight and diagonal, walking and running. Target less than 5 cm
horizontal endpoint error and correct final level. Check the lowered
crossing and post probes separately. Never let a step bypass a pole
or overhead obstacle.

All 57 walking ascents missed the target with the built-in autostep.
Compare a local three-part [shape cast](https://rapier.rs/docs/user_guides/javascript/scene_queries/)
using the existing capsule on full-height edges only. Start from
ground contact, check clearance above, sweep across and cast down
to the rounded contact. Require a supported pavement under the
destination. The extra queries should apply only at the kerb.

## Combined deck comparison

The first combined walk using the D-372 Rapier controller stalled
on the return deck near (−3.237, −20.445) after 93,263 steps at
1.4 m/s. Compare the existing [level sweep](paris-street-barriers.md)
at walk speed on near-zero progress against that run-only control.
Keep the ground witness, level road, skin and full capsule clearance
tests. Require both excursions without a reset, and repeat the wall,
post and raised kerb controls.

The combined run also lost 132.58 mm on the flat island at step
17,126. Compare the same level sweep on the Cygnes support with
the road-only control at identical authoritative positions. Retain
the 10 cm correction limit and exclude the incline by normal and
height. Keep the existing retry on rising faces.
