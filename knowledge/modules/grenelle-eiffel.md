---
type: Module
title: Eiffel landmark from Bir-Hakeim
description: Place a distance model of the Eiffel Tower and upstream terrain in the mapped bridge view.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/eiffel.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, landmarks, geometry]
generated: { by: "OpenAI/Codex", at: "2026-12-21T10:26:15Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Supply a fixed skyline reference for Q19. Place a daylight silhouette at the projected centre of Wikidata Q243. Use the same geometry for the deck, aerial and reflected views.

# Concepts

The visit uses east, up and south in metres. Translate the axis to the mapped centre and rotate the plan by 45 degrees so the feet lie near cardinal directions. Use the [pinned dimensions and references](../oracles/grenelle-route-geometry.md#eiffel-landmark-trial-2026-12-16).

# Architecture

Connect rings at successive leg stations with four-sided chords, ties and crossed braces. Use a single upper cage, a stepped antenna, three platform bands and four curved aprons. Batch the coloured members into one indexed mesh. A second mesh extends the left bank from station 80 along the source water boundary. The low sun preset uses lighter haze when the landmark is present.

## Night material

On first night selection, `eiffel-night.mjs` clones the material only for the tower. The [streamed version](../algorithms/paris-landmark-night.md) uses the same wash on merged faces.
Keep the upstream ground on its original material. A 256 by 32
linear emission ramp uses local height along one axis and member
colour and normal along the other. The three deck elevations drive
a brighter rim and a wider wash. Reduce the upper mast contribution.
Use two normalised byte coordinates per vertex. Reuse the material
across dry and rainy nights and release it on abort. During
[twilight](../algorithms/passy-hours.md#twilight) scale the detailed
tower emission with the night fraction. See the
[night trial](../oracles/grenelle-route-geometry.md#night-landmark-results).

# Interfaces

In the sunny browser presets, `river-masonry=light` or
`river-masonry=full` enables [a separate wall finish](../algorithms/river-masonry.md).
It shares the source bank positions and leaves the tower material intact.
With `river-masonry=auto`, the main view and river reflection request
[texture detail](../algorithms/surface-stream.md) independently.
Either light bridge profiles or light sky visibility cap the texture
at 128². Otherwise it can grow to 512².
The [automatic path](../algorithms/surface-budget.md) reclaims
inactive textures and restores the original bank until the pair
is ready again.

The [city stream](../algorithms/paris-landmark-stream.md) also uses this daylight mesh as an independently selectable object.

Use `--eiffel` on the [bank cook](grenelle-riverbank.md). The geometry trial compares two otherwise identical manifests. The `beacon` probe compares three night finishes with the tower hidden at the same eye. The `landmark` browser mode requests canvas antialiasing and measures a tower visibility mask in each condition.

# Invariants

Retain the original water and physical geometry. All 16 foundation corners must rest on the added surface. Verify the height, base, deck bands and bearing in decoded world coordinates. Compare the local tangent placement against an independent Earth-centred WGS84 projection.

# Knowledge

[Landmark checks](../oracles/grenelle-route-geometry.md#eiffel-landmark-trial-2026-12-16) separate projected direction from visible pixel coverage. The view faces the monument from the walking spawn. The eye for the high check is 600 m above local zero.

# Reuse

Only the registered bridge frame and shoreline indices are supported. The [daylight study](grenelle-daylight.md) covers the other cameras.

# Limits

The upstream bank is a visual surface. The combined visit adds [illustrative trees](../algorithms/eiffel-bank-trees.md) across the six local weather presets. The datum, intermediate widths, bracing, shaft, paint and sky are illustrative. No physical access, surveyed surroundings, measured lighting or structural simulation. A fixed high camera does not test continuous descent.
