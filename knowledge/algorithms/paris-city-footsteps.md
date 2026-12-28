---
type: Algorithm
title: Confirmed municipal footfalls
description: Drive a local stride cue and optional material voice from accepted fixed-walk inputs.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-footsteps.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, audio, movement]
sources:
  - id: gait
    title: Grounded stride cadence
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/prediction.js
  - id: regional
    title: Regional support selection
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact/animation/replica/footfalls.rs
  - id: voice
    title: Local Web Audio graph
    resource: https://github.com/smichea/osage/blob/main/crates/osage-sound-web/web/footsteps.js
generated: { by: "OpenAI/Codex", at: "2026-12-20T04:33:42Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The [live municipal camera](../modules/paris-city-live.md) follows
confirmed positions without running local physics. A single displayed
frame can cover several acknowledgements.

# Idea

Use the S6 distance threshold[^gait] on consecutive confirmed feet.
Keep cadence independent of painting and of the visitor's audio choice.

# Method

Keep the [pending array](paris-city-steps.md) and its last input
number before retiring the offered prefix.
Accept horizontal travel only for increasing applied numbers within
that bound. Use the fixed grid's supported poses.

For two to six acknowledged commands with a change of direction,
replay the horizontal free steps using the detailed predictor's
stride scale[^gait]. Round headings and successive coordinates to
binary32. Unwrap bearings relative to the first leg. Require a
total angular span of at most 135° on legacy poses. With
[regional evidence](paris-stride-evidence.md) instead require
that the count covers the acknowledged group, allowing reversals.
In both cases require an endpoint within 0.1 mm
of the confirmed horizontal position. On the legacy path a common forward axis then
retains at least cos(67.5°) of the distance. Use all legs, including
interior turns. Interpolate height by input number and replace
the final point with the confirmed feet. Reject an incomplete
prefix or a neutral command. Fall back to the original chord if
any check fails. Never advance the camera from this reconstruction.

Apply the cadence to each retained segment. Divide travel by
elapsed input time to estimate speed. At 0.75 m show Pas or Course.
When enabled, query the verified scene contact triangles using the
regional support ray[^regional] and send the strike to the local
graph[^voice]. For a strike within a confirmed segment of horizontal
length d, the remaining cadence distance r lies past the strike.
Interpolate all three coordinates at 1 − r/d before querying the
surface. Muted strides skip both interpolation and lookup. A double-sided ray from 0.87 m above the feet extends
0.96 m down. The nearest surface chooses the voice. Unlabelled
surfaces and misses use asphalt.

D-707 listens for visiting players independently of avatar
rendering. Reuse the [moving listener](moving-footsteps.md)
with up to eight ground voices. Passy traffic reserves two
of those slots for the [selected motors](passy-motor.md). Prefer regional footfalls. In
their absence, use the detailed visit's nearbyFootsteps tracker
on player transforms only. A 12 m radius gates both indications
and audio. A new player establishes a silent baseline. Stale
ticks, gaps over ten ticks and jumps beyond three metres cannot
trigger a strike. Lift the source 8 cm and rotate the vector
from the local eye into listener space. Retain the source point
and update active paths on listener motion and turns. The
material comes from the stamp or the same support ray as local
strikes. Captions sample direction at onset.

D-709 prefers [regional passage paths](paris-passage-routing.md)
when that graph is present. Rotate its relative vector into the
listener frame. Otherwise a tagged visit can publish the measured
Grenelle door and connected court. Use the same
[courtyard aperture test](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/courtyard-audio.js)
as the detailed route. Recompute active ground paths on public
door updates even with a stationary listener. Captions keep their
geometric direction. Missing states and unmodelled routes keep
the direct fallback.

# Invariants

The six-input running window and the 24-input walking button both
cover less than one stride. Ignore duplicates and reject longer
jumps and excessive speeds. Clear the stride remainder and worklet
generation on grant change, hidden document or lost graphics.
Muting disposes the graph and keeps visual cues active.

# Cost

A bend costs at most six candidate positions. It reuses the
existing input history and adds no network traffic.
An audible strike adds one linear interpolation and reuses the single support
query. The audio button opens a 48 kHz
context and loads verified contact data beside the worklet. Each
strike tests mesh bounds and candidate triangles. The local lookup
remains cached across mute cycles.

# Failure modes

A matching end can hide sliding or a change in elevation.
The fallback chord can miss steps during reversals when evidence is unavailable. Acknowledgements spanning 0.75 m or more
reset the remainder, including a coalesced 24-input run.
Datagram timing and measured contact impulse are unavailable.
A successful silent worklet receipt cannot measure speaker latency.

# Alternatives

Road visits can publish explicit regional footfalls. Detailed visits
measure each grounded prediction step on the client.

# Oracle

Run check-city-footsteps.mjs with the material-tagged manifest and
set `OSAGE_CITY_AUDIO=1` for check-city-walker.py --browser. The
browser uses a silent sink and verifies worklet receipts and cues.

D-819 sweeps 60 strike offsets between −295 mm and +295 mm across
the first published approach boundary on c531a951 and 5be8f77b.
Use straight segments at 1.4 m/s in groups of 1, 2, 6 and 24
inputs and at 4 m/s in groups of 1, 2 and 6. Check one lookup
and one ID per strike. In each manifest the endpoint disagreed
with the known crossing material on 90 of 480 walking and 30 of
360 running strikes. The interpolated lookup agreed on all 840.
The sweep deliberately concentrates strikes near the boundary.

D-821 through D-823 compare grouped poses against individual
binary32 positions on synthetic level paths. On a six-second
right-angle zigzag the chord counted 7 walking and 22 running
strikes. Reconstructed batches of six recovered the reference
11 and 31. Starting near the real paving boundary, five batch
sizes (2 through 6), three bends (45°, 90°, 135°) and two speeds
matched individual IDs and material choices, with horizontal
strike error below 0.1 mm. Negative controls cover clipping,
reversals, incomplete input history and excess acknowledgements.
This test supplies the endpoint poses without regional collision
simulation. The silent browser check covers normal playback.

D-824 adds a regional check. Set `OSAGE_CITY_STRIDE_GRID` to the
built `trace_walk_grid` executable for check-city-footsteps.mjs
with c531a951. It checks the manifest, header and height hashes
and each start footprint. Every sixth simulated position goes
to the legacy client, every position to the reference. Both
counted 38 strikes on 38 direct stops, 114 on 38 slides past
Passy lamps and 13 on two turning paths. Chords alone counted
95 on the slides and nine on turns. The two reversing paths
lost all 13 strikes without the regional count. D-825 tests
reversals with the actual field on a local gateway.

Pass the built osage_sound_web.wasm as a second argument to
check-city-footsteps.mjs with the connected courtyard manifest
to compare identical paving strikes through the panel. Set
`OSAGE_CITY_DOOR_AUDIO=1` on the browser check to run a second
document with controlled door states and inspect the actual
worklet commands with the source and listener held fixed.

# Reuse

Run bundle-footstep-materials.py on the D-700 visit and rebuild the
municipal inventory for its new digest. The fixed walk server must
serve the same revision. For D-709, run bundle-courtyard-patrol.py
on D-706, then bundle-door-acoustics.py with `--connected-court`
and rebuild the inventory against the final manifest. The last
patrol moves from the junction to the passage in this variant.

For D-711, run `python3 city_door_fixture.py SOURCE OUTPUT` from
`worlds/ville-paris` on that connected manifest. Rebuild with
`python3 city_inventory.py MANIFEST INVENTORY_DIR --passy-shore --canopy --asphalt --daylight`.
Run `python3 check-city-walker.py --browser --door-peer SERVER INVENTORY_JSON MANIFEST`
with osage-dev-credential next to paris-server. The temporary loopback
region trusts the development issuer for this mode. Its ordinary SDK
operator opens, closes and reopens the panel while a silent municipal
listener records accepted ground events. On a dressed inventory,
`OSAGE_CITY_DOOR_UI=1` gives the municipal listener the controls
and makes the moving SDK peer an anonymous observer. The same
four phases must still produce seven accepted footfalls. The fixture depends on the
fresh region's arrival spiral and the published passage orientation.

[^gait]: The detailed visit accumulates distance on fresh simulation steps.
[^regional]: The regional mesh uses Rapier.
[^voice]: The local AudioWorklet acknowledges a nonzero onset.
