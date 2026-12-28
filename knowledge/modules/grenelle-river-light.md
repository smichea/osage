---
type: Module
title: Grenelle river light
description: Render a clipped planar reflection of the bridge and banks on the mapped Seine.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/conditions.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, water]
generated: { by: "OpenAI/Codex", at: "2026-12-21T20:35:37Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Show the bank and viaduct from low angles in the [high and low sun presets](grenelle-daylight.md) and reflect the [illuminated tower](grenelle-eiffel.md) at night. Keep the visit polygon and original day surface.

# Concepts

The source polygon is horizontal at local Y zero and translated to river level. A proxy rotated by minus 90 degrees about X converts the local XY plane of three.js Reflector into that horizontal plane. Use (x, −z, 0) as proxy coordinates.

# Architecture

Hide rain lines, the river and district passers farther than 35 m during the clipped mirror pass. Keep district players at any distance. Preserve renderer call counts across the nested render. Pass the texture and projection matrix to the standard material. Mix three drifting samples of [filtered river slopes](../algorithms/grenelle-river-slopes.md). The river receives sun shadows and stays out of the depth pass. Perturb the projected texture lookup and mix it with the shadowed water using a fifth power Fresnel approximation. Fog and output conversion follow the mix.

The visit owns one target for high sun, low sun, night, rain, rainy night, simulated twilight and regional weather. Switch
the material before the new preset draws and invalidate the target
even when both presets use the same material. On rain selection use
the world-space plane at −6 m to catch drops above open water. The
first surface seen from above still wins under the deck. Over water
use a 14 m fall instead of 7 m and retain the same velocity. Identify
the water by its full node name because the bank shares the source ID.

During [twilight](../algorithms/passy-hours.md#twilight) blend the
unmodified outgoing light with the entire wave and reflection result
in linear RGB. Scaling only the reflected colour would leave the
dark water tint and ripples visible at the daylight boundary. Restore
full weight when switching to manual reflection presets. Full daylight
uses the original material without a mirror pass.

The option `reflection-detail=auto` prepares [reflected geometry](../algorithms/reflection-detail.md)
on the first water preset. Eligible island and bank trees share a
simplified index buffer only during a fresh mirror draw. The ordinary
day view never triggers preparation. A failed preparation keeps the
original source geometry.

With `reflection-samples=auto`, apply the [sample filter](../algorithms/sample-filter.md)
to full-detail trees in the 640 × 360 single-sample mirror.
The mirror's actual camera supplies the projection. With
`reflection-samples=motion`, allow [index reuse across small
movements](../algorithms/sample-motion.md). Both choices keep
the current camera for the mirror draw. When reflection detail
is also active, meshes already switched to a simplified
index retain that index. The sample filter restores its sources
on exit and releases its own indices on abort.

# Interfaces

The visit loads the installed Reflector addon through the site server. Only the mapped source SURF_EAU0000000000144775 with floating point render target support uses the effect. Each draw supplies seconds from the world clock in regional weather and simulated hours or the local clock in manual presets, held at zero for reduced motion. [Rain impacts](../algorithms/grenelle-river-impacts.md) use the same time.

# Invariants

With `reflection-window=auto`, run the [receiver test](../algorithms/receiver-visibility.md)
on the active reflective surface. A rejected view invalidates
reuse and leaves the last real sample intact. Release the
hook on abort. Apply the [shared raster bounds](../algorithms/reflection-window.md)
only to visible dry draws without short-step reuse. Bound all three
wave phases together. Invalidate a restricted image on the
first positive rain strength or change to a motion mode that
can reuse the target after a translation. Unknown or absent
options keep the full mirror.

During twilight, compare night weight with the value at the last
mirror refresh. Refresh on a difference of at least 1/128 and
whenever the full-night endpoint replaces a partial sample. Retain
the [regional phase check](../oracles/grenelle-route-geometry.md#regional-river-loop)
when reduced motion holds the waves still.

Projection changes, preset activation and 250 ms of clock separation invalidate the target. [Regional reflections](../oracles/grenelle-route-geometry.md#regional-river-loop) use weather phase for this check even when reduced motion holds the waves still. Manual presets use wave time. Camera motion also invalidates it except for [small horizontal steps at night and in manual daytime rain](../algorithms/grenelle-river-motion.md). Restore hidden meshes and the statistics reset mode after each mirror pass. Restore the previous [opaque order](../algorithms/grenelle-opaque-order.md) when leaving all reflective presets. Release the target, slope and impact textures and both temporary materials on abort. No change to physical contact or navigation.

# Knowledge

The [night comparison](../oracles/grenelle-route-geometry.md#night-seine-results) isolates reflected tower pixels while keeping the landmark visible in the main view. The [reflection trial](../oracles/grenelle-route-geometry.md#seine-reflection-trial-2026-12-16) compares the original surface, a refreshed mirror and reuse at fixed wave phase.

# Reuse

For a different water plane, first adapt the proxy transform and local coordinates. Allow one extra scene pass and a 640 × 360 half-float colour target with depth.

# Limits

No refraction, wave displacement, underwater view or flow model. The projected lookup clamps at image edges. At rest the reflection of moving objects can lag by a quarter second. In a manual preset with reduced motion it stays fixed until the view or preset changes. Continuous turns still require a new pass each frame.
