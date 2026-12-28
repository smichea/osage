---
type: Module
title: Grenelle browser daylight
description: Preview high and low sun on the bridge with cached static shadows and illustrative wall finishes.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/conditions.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, lighting]
generated: { by: "OpenAI/Codex", at: "2026-12-26T14:53:12Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Inspect the lighting of the mapped deck from the ordinary walk. Select Soleil haut (`condition=sun`) or Soleil bas (`condition=sunset`) in the visit.

# Concepts

The high and low presets keep fixed directions. The separate
[simulated day](../algorithms/passy-hours.md#solar-direction)
moves a directional light with a separate [Passy depth map](../algorithms/passy-sun.md). The sky dome follows the camera and draws first. The [opaque river](../algorithms/grenelle-opaque-order.md) draws after the banks. At low sun the fixed depth map covers 312 m in each light-space axis. Receivers outside that square lose the shadow.

# Architecture

After optional building batching, record the original flags, geometry and materials. A 2048-square PCF depth map captures opaque static meshes once, excluding the water surface from the casters. Apply [river light](grenelle-river-light.md) to the mapped Seine when supported. Use an exponential fog density of 0.0037, reduced to 0.00135 in the [Eiffel study](grenelle-eiffel.md). Use a colour gradient on a sphere with exponential distance fog. World XZ coordinates repeat a seeded linear grain texture every 5 m on the reference ground and untextured road. Visits carrying the [asphalt material](grenelle-road-finish.md) retain their maps under direct sun. Fit whole bays to plain vertical rectangles of the mapped extrusions. Repeat a 4 by 4 tile and keep cap UVs on an unpainted margin. Skip walls narrower than 2.1 m or lower than 2.6 m.

The optional [sky visibility layer](../algorithms/sky-visibility.md)
takes the real road mesh and the elevated rail, iron and edge faces.
Raised paint receives the same light. Use `sky-visibility=light` or
`sky-visibility=full` under either sun. The first sun choice requests
a worker. Continue with ordinary sunlight while it runs. The layer
fades in over 300 ms with at most 50 ms of progress per update.
Reduced motion applies the ready layer immediately. The next mirror
draw refreshes the reflected lighting on completion. Leaving the sun
presets restores the original surfaces. Abort disposes the layer.

Use `early-depth=auto` to test the [selective depth pass](../algorithms/early-depth.md)
on the opaque road. It follows the active road geometry under
both suns and switches off when leaving the daylight layer.
The default keeps the ordinary opaque order with no extra draw.

The optional [viaduct profiles](viaduct-profiles.md) replace plain
uprights under the two sun presets. Use `bridge-profiles=light` or
`bridge-profiles=full`. The sky request snapshots the supports and
beams independently of the profiles used by either colour view.
It includes the recessed vertical bases for sky filtering where
the stone extends below the road. The directional caster is unchanged.

The [island-facing girders](cygnes-girders.md) sit below the road and participate in the static shadow pass. The [weather cycle](../oracles/grenelle-route-geometry.md#island-weather-cycle) keeps the island surfaces and static grass visible in all presets. High and low sun add the moving grove and cached shadow map. The access variant adds [staggered stone courses](../algorithms/cygnes-stone.md) to the path and retaining walls. Its [planted verge](../algorithms/cygnes-verge.md) shades the ground around the eight detailed trees and batches short grass near the ramp. The [moving tree batch](../algorithms/cygnes-grove.md) replaces up to eight nearby [crossed cards](../algorithms/cygnes-cards.md) further along the path.

For the [island kit](grenelle-cygnes.md), use back faces for shadow depth. This applies to the shared banks, island and distant proxy trees. Keep both sides for visible surfaces and for the separate detailed foliage casters. Restore the previous shadow side when leaving the preset. The [deck trial](../oracles/grenelle-route-geometry.md#island-shadow-results) checks the illuminated lawn and path shadows independently.

The [surface check](../oracles/surface-budgets.md) can select
`road-surface=light` or `road-surface=full` for the untextured
opaque road. Keep the world projection, tint, collision and terrain.
One [aggregate](../algorithms/surface-pyramid.md#aggregate)
finish in room 127 supplies the 128² colour or 512² relief cap
through [shared lighting copies](../algorithms/surface-stream.md#reuse).
For either cap, `road-grain=varied` adds [continuous offsets](../algorithms/aggregate-projection.md)
to the packed road surface. It leaves the original material
and ordinary daylight unchanged.
The isolated detailed sampler trial adds `road-filter=5`.
Default to four in both profiles. Author-supplied road textures
retain priority. The separate reference ground keeps its grain.
The worker can evict the road plane after 24 inactive frames.
Refresh the reflection after each active map change. The
source, capsule and sky materials use the same decoder.

The [high sun trial](../oracles/grenelle-route-geometry.md#s6-high-sun-trial-2026-12-17)
keeps the direction of ordinary day and places the light farther from
the centre to include upstream casters. Extend the square to 428 m
to reach the S6 courtyard in this projection. The depth texel spans
20.9 cm instead of 15.2 cm. Change the gradient and fog colour together.
Each solar selection invalidates the static map and reflected view.
Reuse the map allocation and update the existing dome colour attribute.

# Interfaces

Use `surface-light=meadow`, `gloss`, `fog`, `paint` or `all` for the
[daylight checks](../oracles/surface-budgets.md#daylight-materials).
On the Passy bank the [meadow mask](../algorithms/meadow.md)
requires the graded fixture's two known vertex colours and
homogeneous triangles. Retain the kit's daylight shadow side
and restore the shared original. The [specular trial](../algorithms/sky-gloss.md)
requires bridge profiles. The combined treatment uses the
profile's budget unless `surface-detail` overrides it.

| Detail | Meadow fields | Reflected sky | Paint relief |
|---|---:|---|---|
| light | 2 | Constant .45 factor | None |
| balanced | 2 | Elliptic approximation | None |
| full | 4 | Clipped arcs | [Paint grain](../algorithms/paint-grain.md) |

An isolated paint request selects the grain at either size.
[Directional haze](../algorithms/sky-fog.md) applies to the
landmark and daylight bay façades. Its .09 reference grey
represents a shaded card one stop below .18. Its colours
follow the high and low sun presets. Centre the dome separately
on each render eye, including the mirror. No trial is selected
by default. These fixed budgets do not automatically select a
shader from measured frame times.

The optional `distant-trees=directional` uses the shared
[directional foliage module](../algorithms/foliage-views.md) in
sun and sunset for a distant island without walk access. The bank
retains the original shadow geometry. A missing worker or failed
preparation leaves the solid trees in place.
The additional `distant-trees=auto` trial uses the same source
and [atlas pool](../algorithms/foliage-budget.md) with a 256 KiB
texture allowance if either `bridge-profiles` or `sky-visibility`
is `light`, otherwise 1 MiB. The choice is fixed during preparation.
Use `--bridge-foliage-budget` for paired tests at three heights.
The experimental `tree-filter=detail` selects the small-card
filter on a four-sample canvas only. Check the sample count at
setup, before binding offscreen targets. This includes the reduced
viewport drawn into the same canvas. Leave it off for the baseline.
With either directional option, `tree-reflection=footprint`
selects the current river mirror for the experimental alpha
cutoff. Check target identity on each draw so a separate
[detail view](grenelle-detail-view.md) keeps the ordinary mask.
For a single reflected grove, `tree-reflection=sorted` uses
partial coverage and depth ordering in the mirror. The opaque
bank precedes the transparent cards. The footprint cutoff
remains available if the split draw is ineligible. A mirror
created before or after the grove gets the same callback.
Use `--bridge-foliage` to compare all three modes in the water.

For a visual island without walk access, `distant-trees=cards`
uses the [packed tree geometry](../algorithms/indexed-replacement.md)
in both solar presets. It shares the raster job with any bridge
cards. Keep drawing the source until preparation finishes. These
options use [the same layer 30 helper](../algorithms/shadow-replacement.md)
under the fixed sun. Returning to day detaches the child and
releases the layer after the last group. A missing helper or
variance shadow map leaves the full geometry. The access bundle retains its
moving grove. The option leaves the nearest eight models intact.

Pass the renderer to visitConditions. Bind visual after admission, call draw with the active camera and abort the visit signal to release textures, geometry clones, materials and depth storage.

# Invariants

Leave the contact object and source arrays intact. Keep existing UVs on authored facades. Switching back to day restores the original surfaces and lighting. Rain may be selected between two low sun views.

# Knowledge

The [fixed camera comparison](../oracles/grenelle-route-geometry.md#bridge-daylight-comparison-plan-2026-12-16) separates road shadow reception from the other changes. The [native sun method](../techniques/sun-shadows.md) supports a longer moving view with cascades.

# Reuse

Use this preset on the fixed bridge tile. Rebuild shadow depth when changing the light or static scene.

# Limits

Window locations and material values are illustrative. The static map excludes moving actors. During watched recovery, the [road shader](../algorithms/recovery-sun.md) handles one detailed pedestrian separately. Openings and sky radiance remain unmeasured and the presets have no time of day model. The two 512-square textures and the depth map remain allocated after the first selection until the visit ends.
