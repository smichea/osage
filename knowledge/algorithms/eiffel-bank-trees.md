---
type: Algorithm
title: Planting the upstream Eiffel bank
description: Space distant trees along the mapped river edge while keeping the tower visible from the island crossing.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/cygnes-cards.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, vegetation]
sources:
  - id: cards
    title: Osage tree cards
    resource: https://github.com/smichea/osage/blob/main/knowledge/algorithms/tree-cards.md
generated: { by: "OpenAI/Codex", at: "2026-12-18T09:40:08Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The upstream wall behind the island crossing presents a bare edge.
Planting the entire reach can hide the base of the Eiffel Tower.

# Idea

Trace the top edge of the [landmark bank](../modules/grenelle-eiffel.md)
and reserve a widening gap towards the monument. Use the existing
[island views](cygnes-cards.md) of the indexed broadleaf tree[^cards].

# Method

Read the 25 paired top and wall quads from the bridge end.
Start nine metres along the edge and carry the unused distance
through bends so samples stay 12 m apart along the line.
Move each site seven metres towards the inland end of its section.
Use the crossing centre between the bridge edges as the eye.
Project the site onto the horizontal eye-to-tower line. Reject it
when the perpendicular distance is below ten metres plus 90 m
times the ratio of projected distance to landmark range.

Rotate successive accepted crowns by 2.4 radians. Vary height
between 8.4 and 11.6 m sinusoidally and scale the horizontal
dimensions by 83 percent of the vertical factor. Offset the
model minimum onto the surface. Project the same three planes
as the island foliage into one static mesh.

# Invariants

The bank owns one static mesh across all weather presets.
Its material and the solar grove share the same crown atlas,
rank texture and transition levels. Slot zero keeps the bank
at distant detail. Release the solar grove before disposing the
bank resources. Keep the placement visual only.

# Cost

58 sites and 348 triangles in one colour draw on the combined
pin. The planted visit prepares one 1 MiB mipmapped atlas even when
the user never activates the solar rig. Solar activation reuses
the atlas. The planes incur overdraw and cast no shadows.

# Failure modes

The layout assumes the registered paired quads. These are
illustrative sites. The gap protects a particular sightline.
Side views can overlap the tower. Distant foliage thins under
mip filtering. Only sun and sunset use the moving island grove.
In other presets a cold load can show the bare bank until the
[worker](cygnes-crown-preparation.md) supplies the images.

# Alternatives

The kart pipeline preserves coverage at each mip level. The
existing daylight atlas avoids baking a second set of images.
Full detail at all sites would submit over a million triangles.

# Oracle

[Bank support and tower masks](../oracles/grenelle-route-geometry.md#upstream-planting).

# Reuse

Recheck the shore layout, tree bounds and tower bearing on any
new pin. The width of the protected view depends on the landmark.

[^cards]: [Tree cards](tree-cards.md).
