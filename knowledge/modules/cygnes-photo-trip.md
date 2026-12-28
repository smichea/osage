---
type: Module
title: Cygnes photo walk
description: Guide a local player through three viewpoints and keep an in-memory album.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/courtyard-guide.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, camera, walking]
generated: { by: "OpenAI/Codex", at: "2026-12-19T04:11:37Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Offer the Q19 errand on the local island start. Take a postcard on the island, on Pont de Bir-Hakeim and at the Passy shops. Leave the normal walk available without a mode selection.

# Concepts

The same point can appear twice on the walking circuit. Bind each shot to the ordered leg of the guide as well as a horizontal radius of 1.5 m. The first shot opts in. The other two hold the guide at their stops until the player takes a picture or cancels.

The [municipal walk](paris-city-live.md) shares this guide but uses
`finishInCourt` with a required doorway admission. In this mode
the island start is unavailable. The guide keeps the entry target
until the caller reports a crossing, then points to the published
courtyard arrival instead of the return leg. Before completion,
`withdraw()` restores the entry target without replaying the bridge
approach. Only an explicit `startReturn(pose)` near the completed
arrival appends the reverse leg. On this leg `withdraw()` unlocks
the street corners and re-entry restores the first corner behind
the door cue. An optional instruction on the guide call changes
the text at the gated target while preserving its bearing and
admission state. The Passy access check
also exercises a skipped admission and positions on either side
of the 0.45 m finish radius.

# Architecture

The [client](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/client.js) requests one copy of the next resolved view. The camera and weather remain under player control. Read the canvas in the render task, before WebGL may discard its contents. Display the results under the walk controls.

# Interfaces

The municipal view also consumes the Passy stops through
`passyGuide`. Start with P on the bridge and use R at the displays
to retrace the route. The guide reads accepted feet and supplies
directions. Movement still requires player input.

Press P on the focused walk canvas or use the photo button. The guide exposes photoReady, photoGoal, takePhoto and cancelPhotos on island starts. Cancelling discards the album and releases the hold. Restarting reloads the scene.

# Invariants

Only the local guided island walk offers the control. No regional action, page pixels, file write or upload. Repeat input cannot count twice. The album holds at most three canvases bounded by 640 × 360 pixels each, at most 2,764,800 bytes of RGBA8 pixels before browser overhead.

# Knowledge

[Photo walk check](../oracles/grenelle-route-geometry.md#cygnes-photo-walk). The [walking camera](grenelle-walk-camera.md) still controls the view and its collision limits.

# Reuse

Choose stops by their leg in an ordered walk. Sample the final resolved canvas for both regular and fine detail views.

# Limits

Credit depends on location and sequence. The player chooses the framing. No subject recognition or persistent gallery. Copying can stall the frame on the three requested shots.

## Walking to the next picture

After taking the first or second picture the local player can
choose **Suivre le guide**. Each activation creates a fresh
[followPhoto stepper](../algorithms/cygnes-photo-steering.md) for one leg. It consumes the same corners
as the manual guide at 60 Hz. Take the shortest yaw arc at up to
120 degrees per second, turn in place until the target is within
one tick, then use the walking stride and the existing capsule.
The tighter 45 cm arrival distance keeps the automatic stop
inside the manual 1.5 m photo zone. The player still triggers
each picture. Pausing keeps the album and current waypoint.

Compare [kart lookahead](kart-racecraft.md) and [the walking
trial](../oracles/grenelle-route-geometry.md#guided-photo-stops).
The stepper keeps one corner and best distance. It stops after
three seconds without gaining five centimetres, allowing a full
half turn. It has no detour planner. Pressing a key in the view,
clicking the canvas, losing window focus or switching tabs
interrupts the leg. The camera resets to the opening pitch when
the player chooses to follow again.

## Paved island start

The combined local visit follows the [paved edge](grenelle-road-finish.md#paved-deck-edges)
on the long legs. Cross at the landing before turning along the
bridge, use a lateral station of +10.95 m and rejoin the existing
Passy crossing. The last return cue leads to the bridge photo
stop. The regional route, the original courtyard start and
fixtures without walk maps retain the earlier targets. The
[route check](../oracles/grenelle-route-geometry.md#paved-bridge-walk)
distinguishes the paved variant from the original replay.

## Local passers

With pedestrian assets the [bridge promenade](../algorithms/bridge-promenade.md)
runs independently of the album and camera choice. Clear **Passants
du pont** or load the island with `passants=off` to omit the local
pedestrians. Enabling them again resumes the simulation. They have
no shared state. Once loaded, they can block a direct approach.
Step sideways to pass a queue.

## Local traffic

On the combined paved visit with pedestrian assets and a vehicle
role, one [local car](../algorithms/island-traffic.md) approaches
the crossing and waits for the visitor. Set `circulation=off`
to omit the car. This control is independent of Passants du pont.
The local car has no passenger camera or regional identity.
**Pas et voiture** enables the [motor and tyres](paris-road-web-audio.md#island-motor)
along with footsteps. Audio starts disabled.
