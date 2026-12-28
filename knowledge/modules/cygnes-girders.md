---
type: Module
title: Cygnes deck girders
description: Fit repeated painted iron panels to the island-facing edge of the illustrative deck.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/cygnes-girders.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, geometry]
generated: { by: "OpenAI/Codex", at: "2026-12-17T21:18:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Give the deck depth at eye height from the [island](grenelle-cygnes-access.md).
Keep the island entrance clear.

# Concepts

Compare the local Three.js r187 BoxGeometry, BufferGeometryUtils
mergeGeometries and InstancedMesh implementations. The street
building batch merges unique pieces. The [grove](../algorithms/cygnes-grove.md)
reuses a model for each tree. A flat projection on the deck edge
retains a straight silhouette. For repeated ribs and raised rivets,
merge the pieces of one bay, then instance the bay over both spans.
Target one extra main draw, fewer than 20,000 triangles and no
change to the road surface or opening. Compare the projected edge
and dressed edge from the same camera.

# Architecture

Derive the along-deck direction and outward normal from the first
rail box. The two end posts supply the top elevation and outside
edge. Fit whole bays to each span between its outer end and the
nearest post. Keep hardware below the road and inside the 1.6 m
slab depth. Use the existing iron colour as a reference.

# Interfaces

cygnesGirders takes the visual rail mesh and returns a single
instanced mesh in the same parent coordinates for visitConditions.

# Invariants

Retain the road, ramp, rail, contact shapes and grid. The batch
owns its geometry, material and instance data. Dispose all three
at the end of the visit.

# Knowledge

The [geometry trial](../oracles/grenelle-route-geometry.md#island-deck-edge)
checks the placement against the actual cooked rail.

# Reuse

Only the two-span visual rail layout from cygnes_access.py is supported.

# Limits

The ironwork is an artistic study. No survey of the bridge structure
or load-bearing calculation is implied. The panels have no collision.

## Bir-Hakeim railing

On the combined pin, bridgeLattice reads the viaduct iron primitive
and the split island rail. The two sides each have ten handrail
sections and 47 original posts, one of which the island cook
removed from the index. Use the two landing piers in place of
that post and skip the span between them. Continue the end grades
to the ends of the handrails. Interpolate between post bases and
heads to place a lower rail, horizontal stringer, uprights and
crossed straps with a central fastening.

Unlike the fixed girder profile, each sloping member has a distinct
length and orientation. Map the x axis of a unit box to its endpoints,
use the transverse axis for depth and their cross product for width.
One shared geometry and material serve 1,600 instances. This keeps
the main pass at one extra draw. A single bounding sphere can submit
all members outside a narrow view. See the [railing trial](../oracles/grenelle-route-geometry.md#bir-hakeim-railing).

The layout depends on the pinned iron vertex order and common
coordinate frame. The pattern is illustrative. Crossing the edge
still depends on the original contact scene.
