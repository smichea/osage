---
type: Algorithm
title: Two-sided bridge patrols
description: Spread half the Grenelle junction population along four bridge tracks while retaining a concentration control.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/bridge_patrols.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, simulation, pedestrians]
sources:
  - id: junction
    title: Junction and quay comparison
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-junction.py
  - id: plugin
    title: Fixed-tick population check
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/examples/junction_patrol.rs
generated: { by: "OpenAI/Codex", at: "2026-12-19T01:25:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

D-697 shows 32 junction walkers clustered across 35 pixels on
arrival. Keep the junction as a dense replication control.

# Idea

Use the quay control's staggered endpoints[^junction] in a frame
aligned to the existing bridge. Keep the [walk grid](walk-grid-routing.md)
and server avoidance behaviour unchanged.

# Method

Retain odd slots. Even slots cover four tracks at ±8.4 and ±9.6 m
from the deck axis. Place four 22 m segments per track at 2, 25, 58 and
84 m from the endpoint. Shift the starts 0.4 m between successive tracks
and reverse adjacent segments and neighbouring same-side tracks.
Project the first two metres of the route onto the unit deck axis.
Require a 2.5 m gap between that interval and each new segment.
Probe the centre and both radius offsets every 10 cm against the
horizontal projection of road triangles. Run the existing world
plugin[^plugin] on the control and candidate before publication.

# Invariants

Only the walk header role changes. Keep each slot's radius and the
last junction assignment. Use a fresh roster for the new manifest.

# Cost

16 spans × 221 stations × 3 probes. Each probe can scan all road
faces. The two world runs each advance 1,800 ticks at 30 Hz.

# Failure modes

The sampled projection cannot certify continuous disc clearance,
surface elevations or obstacle avoidance. An in-frame root may
be occluded. The interest window can exclude distant actors.

# Alternatives

Keep the concentrated control for density tests. Connected routes
through stairs and shops require more than straight deck tracks.

# Oracle

Require 32 admissions, no five-second pauses and two walkers
crossing the midpoint gate of the first track’s second segment.
The control must have no crossings there. The [live browser
check](../modules/paris-city-live.md) with both
`OSAGE_CITY_WALKERS=1` and `OSAGE_CITY_BRIDGE_PATROLS=1`
requires at least 70 horizontal pixels between in-frame root
bounds at the 640-pixel test width.

# Reuse

Run `python3 bridge_patrols.py SOURCE OUTPUT JUNCTION_PATROL`
from worlds/ville-paris on the D-660 visit. Build a fresh city
inventory against the returned manifest.

[^junction]: The same triangle membership test checks the deck.
[^plugin]: The harness observes public transforms from the Paris world.
