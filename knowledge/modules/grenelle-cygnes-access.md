---
type: Module
title: Cygnes pedestrian link
description: Connect a sloping pedestrian surface to the planted island and expand the server walk grid.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/cygnes_access.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, navigation, geometry]
generated: { by: "OpenAI/Codex", at: "2026-12-18T00:43:44Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Test a pedestrian trip from the Grenelle spawn onto the [planted island](grenelle-cygnes.md) using the browser capsule and published walk heights.

# Concepts

The IGN axes meet on the upper deck. Start the new surface at the edge of the road instead of creating overlapping floors in the single height grid. The lower section follows the existing four metre strip.

# Architecture

Pin the canopy GLB. Remove the iron span and post at the opening by their source vertex ranges. Rebuild the remaining rail and two end posts. Replace the first two visible path segments with an incline from local height −1.14 to −4.735. Transfer the remaining path to the collision mesh and split long faces into bands at most 5 m long. Retain the single sided paving and separate lateral wall collider. Expand the grid with the floor alone as the new support.

# Interfaces

Run cygnes_access.py with the canopy manifest and a new output directory. Pass `--compact` to publish [indexed height blocks](../algorithms/paris-height-blocks.md) for the updated server. The printed manifest serves the ordinary visit. The [access trial](../oracles/grenelle-route-geometry.md#cygnes-pedestrian-link-trial-2026-12-17) includes a Node replay and browser mode `access`.

# Invariants

The standalone canopy variant retains every old collision shape, original patrol, route point and existing grid height including holes. Verify the scene digest and allow only the registered dependent roles. Check the capsule and its grid neighbourhood throughout both legs.

# Knowledge

The [diagonal control](../oracles/grenelle-route-geometry.md#first-island-replay) motivates subdivision. The capsule uses the ordinary Rapier controller. The deck, path and walls use the same coordinates in the visual and collision exports.

# Reuse

The visit bundle's expand_grid helper is also used by bundle-bridge-walk.py. The sloping surface and rail fit are specific to two pinned GLBs,
the original canopy and the linked S6 scene after Passy tagging.
The [combined variant](grenelle-passy-access.md#combined-deck-comparison)
retains the original finite cells and fills holes on new supports.
Its guide uses the same islandPath waypoints as the WebSocket trial. A further [arch variant](cygnes-arch.md) adds two portals and four pedestrian barriers.

The [uphill predictor](../algorithms/cygnes-uphill.md) retries a short grounded stride on the rising access face. The access test also checks an uphill wall and ceiling.

# Limits

The incline is an illustrative connection. The browser draws [stone steps](../algorithms/cygnes-stairs.md) over the smooth walking support. [Parapet lanterns](cygnes-lanterns.md) light the approach in the night presets. Actual step dimensions, grades, rail details and surveyed landings are absent. A single height grid omits vertical walls and expands substantially to cover the diagonal path. The path ends within the clipped reach. The replay verifies one centre line and two lateral attempts. The [local WebSocket trial](../oracles/grenelle-route-geometry.md#websocket-procedure) covers the centre line with controlled ticks. The [live browser walk](cygnes-browser.md) checks local WebSocket transport and the follow camera on the ramp. Scene drawing and other trajectories remain separate checks.
