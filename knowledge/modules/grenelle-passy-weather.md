---
type: Module
title: Passy rain and street lighting
description: Catch rain on visual roofs and shade the avenue from fixed luminaires.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy-weather.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, lighting]
generated: { by: "OpenAI/Codex", at: "2026-12-19T23:21:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Make the [avenue](grenelle-passy.md) and its [illustrative blocks](grenelle-passy-blocks.md)
respond to the ordinary visit's night and rain controls.

The detailed visit maps `late` and `late-rain` to the respective
night materials with [closed bookshops](../algorithms/passy-shops.md#after-hours).
Keep the requested preset across visual admission. Selecting a
day or ordinary night preset opens the shutters again.

With a regional tick, [simulated hours](../algorithms/passy-hours.md)
also combine dry daylight with closed shutters before opening.

[Twilight](../algorithms/passy-hours.md#twilight) scales the lamp
map, emissive palette, room colour and pavement spill together.

# Concepts

The [comparison](../oracles/grenelle-route-geometry.md#passy-weather-trial-2026-12-17)
selects an irradiance map for static road lighting and an emission
palette for selected surfaces. Rain uses the existing highest-surface
query with a separate list of visual triangles.

# Architecture

Recover each 24-vertex lens box from the street's linear colour bytes.
At each half-metre texel accumulate the cosine of incidence divided by
squared distance to the source. Fade smoothly to zero at 14 m horizontal
radius. Quantise the sum into a 512-square RGBA byte texture, sampled
linearly on the horizontal road and walk. Sample a black border on
the poles. Use a second coordinate set to select an emission colour
for each lens, red signal and selected pane. Hash the pane index to
keep the same pattern across frames. Use the same wet roughness as
the existing courtyard. Transform visual positions to world space
when building the rain bins. Rebuild once if rain precedes admission.
The [pedestrian signals](../algorithms/passy-signals.md) switch both faces together when the visit receives a crossing decision. They default to stop.

The [rain cover map](../algorithms/grenelle-rain-cover.md) uses the same catch geometry for the deck, quay and courtyard floor. The avenue has its own
grid so its extent leaves the passage resolution unchanged. The grid
also covers the final 1.4 metres of sidewalk on the frontage mesh.
Use the pinned colour bytes (112, 102, 88) and elevation −0.50 m
to bound those quads. Their exclusive palette entry selects pavement
in the fragment shader. Walls and windows retain their dry response. The optional street bundle shades doors, stone and canvas before lighting. It adds [shop interiors](../algorithms/passy-shops.md) after lighting on ground glass under awnings.

The [regional shower](../algorithms/paris-weather.md) also interpolates daytime avenue tint and roughness while water recedes.

## Optional mixed finishes

With the [six-map cook](grenelle-road-finish.md#passy-mixed-street-comparison),
project world X and negative Z on a four-metre repeat. Take UV derivatives
before selecting materials and use explicit texture gradients inside
each branch. The asphalt faces use colour bytes (30,32,34). Cancel
that tint before applying the asphalt colour. The sidewalk faces use
(112,102,88) or (97,88,75). Divide the concrete colour by its measured
linear mean (0.199,0.166,0.114) and mix half the contrast over the
existing stone colour. The first unbalanced trial overemphasised yellow.
Perturb the view-space normal along the projected horizontal axes with
strength 0.34 for the walk and 0.68 for the road. Multiply by packed
green roughness after applying shelter. Remap the dry pavement multiplier
from 0.81 to 0.88 on the frontage strip, preserving the 0.28 wet endpoint.

Prepare the avenue first. Transform the adjoining walk into avenue
coordinates to reuse the same 256 m light map, with a black border
sample for other faces. Its wet night variant uses the same lamp
positions and grain texture. Only the avenue owns those shared maps.
The [slab comparison](../oracles/grenelle-route-geometry.md#passy-street-materials)
covers both sides of the join. The additional maps are optional and
leave existing visit manifests unchanged.

At night a separate [window irradiance map](../algorithms/passy-shop-light.md)
adds diffuse light to the horizontal shop sills and to the two
pavement batches in the mixed bundle. The blocks own this texture.

## Night rain

The mixed street also traces [shop reflections](../algorithms/passy-shop-mirror.md) on exposed wet pavement. The street-only and diffuse controls disable this contribution.

The combined preset retains the night palette and rain geometry.
Clone the illuminated street material and share the diffuse and
emissive maps. Add only the GGX specular contribution of the twenty
lenses to the road shader. Transform the incident directions to view
space and use the physical shader's own attenuation helper with a 64 m
range. Skip the BRDF outside that range. Sample the same mip-filtered
slope texture at seven and 39 metre periods, reversing the axes at the
larger scale. Perturb the local slope and roughness only for the lamp
term. Weight the additional highlight by rain exposure and skip its
lamp loop under full shelter. Preserve the diffuse lamp map and
emission. The texture and shader are created on first use.

# Interfaces

visitConditions binds passyWeather to named meshes, applies each
selected preset and releases generated resources on abort.
Select `condition=night-rain` for the combined preset. The browser
probe uses weather mode on the junction manifest and highlights mode
for the [reflected lamp comparison](../oracles/grenelle-route-geometry.md#wet-passy-highlights-results).

# Invariants

Keep the physical shapes unchanged. Restore original materials when
returning to day. Reserve only unused UV sets. The geometry layout and
linear colours must agree with the pinned cook.

# Knowledge

The [results](../oracles/grenelle-route-geometry.md#passy-weather-results)
cover fixed cameras, a synthetic overhead roof, restoration and cost.
The [awning test](../oracles/grenelle-route-geometry.md#passy-rain-cover)
checks the sidewalk across both batches and a controlled night roof.

# Reuse

Recompute the map extent, lamp groups and pane classification for a
different street kit. Moving fixtures require a different lighting pass.

# Limits

No moving shadows, finite streetlamp area, light from upper windows or calibrated
exposure. Some pane backings sit behind doors. The street batch includes the poles. The rain grid covers the camera neighbourhood
and samples the top surface only. The specular pass approximates each
lamp by a point and ignores occluders. It depends on Three.js r187
shader chunks and assumes the pinned road elevation. The visual roof test grants no support.

## Shop light comparison

Reviewed 2026-12-17. [Howell's configuration factors](https://www.thermalradiation.net/On-line%20appxs%20text%209-27-2024.pdf#page=152)
integrate the projected solid angle of an emitter. Three's local
RectAreaLight uses a polygon and the LTC tables in lights_physical_pars_fragment.
The D-364 static light map accounts for poles alone. For static,
perpendicular panes and pavement, compare a baked diffuse integral with
independent area samples, including the door gap and both sides of the
1.4 m join. Compare the existing half-metre spacing with 12.5 cm.
Target under 10% relative error at registered lit patches, lower error
at the jamb, no added draws and no change by day. Exclude the display,
crossbars and rays blocked by the recess. The test measures diffuse
geometry and leaves specular response and lamp calibration open.
