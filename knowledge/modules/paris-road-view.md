---
type: Module
title: Grenelle vehicle cameras
description: Follow a regional chassis in the browser without taking control of its motion.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/road-view.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, camera, collision, vehicle]
generated: { by: "OpenAI/Codex", at: "2026-12-20T00:14:11Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Show the vehicle from the verified visit and let an observer follow the crossing from inside the cabin or from behind it.

# Concepts

The region publishes a centre and XYZW rotation. Local +Z points forward. The clipped body and axle layout derive from the [wheel trial](../oracles/grenelle-wheel-view.md). The [compact hatchback](../algorithms/road-body.md) adds illustrative glazing, lamps and rims. Daylight Passy traffic requests a [fixed driver](../algorithms/road-driver.md) for each scripted car. Signed displacement along the forward axis turns the wheels.

# Architecture

The displayed lead and followers share [road contact shadows](../algorithms/road-contacts.md). The walker supplies the hit and receiver shapes for clipping before camera rendering.

The detailed lead enables shadow reception on standard materials.
Its instanced followers inherit the corresponding flags when the
batches are created. The [street shadow](../algorithms/passy-sun.md)
can then attenuate direct sunlight at each car. Light clusters
remain unlit. Neither the lead nor its followers enter the depth
map. The detailed view also supplies [moving volumes](../algorithms/passy-car-sun.md)
to the street lighting through the casters field after each draw.
The [paired car control](../oracles/grenelle-route-geometry.md#vehicles-in-passy-street-shadow)
checks simultaneous reception and removal.

The shared session matches the manifest digest and the authored vehicle key before forwarding the Transform. It holds one entity until its departure. The scene smooths translation and rotation at 24 per second. The onboard view hides the cabin and uses an anchor 78 cm above the centre. The trailing view sweeps 5.4 m back and 1.55 m up from that anchor, damps at 12 per second and checks the arm again. Both modes use the [walking camera](grenelle-walk-camera.md) sphere sweep between consecutive displayed positions.

The offline [bonnet recording](../oracles/pedestrian-impact.md#one-bonnet-strike-on-a-shared-recording-clock) uses roadBody() directly. Each frame applies the solved chassis pose without live smoothing and places the tyres on the flat road.

# Interfaces

Read walkOpen with the same monotonic milliseconds used for draw to update both [pedestrian signals](../algorithms/passy-signals.md).

Register onRoadVehicle with the verified key and pass each observation to roadView.update. Draw with the camera, mode and monotonic milliseconds. A false result leaves camera placement to the walker. Dispose when leaving the scene. The displayed eye and direction also place spatial sound and captions.

The municipal `cityTraffic` adapter uses walking mode only. It
attaches the [eight-car batches](../algorithms/passy-convoy.md)
to the aligned visit group. Its optional sky argument supplies
the [glazing reflection](../algorithms/road-glass.md) to all eight
cars through one shared material. On each paint, bind the visible
[shop fronts](../algorithms/passy-front-reflections.md) or clear
their count before drawing the convoy. The optional onMotor callback receives
the accepted pose and motor by slot. Invalid poses and departures
clear that slot in the [selector](../algorithms/passy-motor.md).
Bind the current indication at paint time to handle reloaded
avenue pages. The paint callback returns the same boolean to the
municipal guide, or undefined on eviction or abort. A timed refresh at the motor receipt deadline clears
a stale green indication even when no further samples arrive.
An evicted avenue suppresses traffic paints. The adapter receives
[tyre shadows](../algorithms/road-contacts.md) on the streamed
asphalt and markings and drops them with the avenue. Run
`check-road-view.mjs` to check re-entry, duplicate samples, idle
expiry, removal and cleanup.

# Invariants

Only observers may switch to a vehicle camera. No camera movement changes walker coordinates or grants vehicle input. Missing poses, invalid rotations, departures and disconnects restore walking. Replacing the entity or jumping over 12 m clears interpolation history.

# Knowledge

On both [100 m deck runs](../oracles/grenelle-road-braking.md#the-complete-drive-on-the-regional-state-stream), the minimum conservative distances from the eye to the static scene exceeded 1.30 m aboard and 2.74 m behind. These bounds cover the solver, public SDK and proximity streams. The check computes point distances to contact and transformed visual triangles, then subtracts half the longest step to cover the straight segments between samples.

# Reuse

Run `node worlds/ville-paris/visit/route/check-road-view.mjs` for synthetic wall and lifecycle tests. Pass the deck oracle output directory to include both surfaces and all three traces. The [shared session test](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-shared.mjs) covers late subscription, competing entities, stale state, departure and reconnection.

# Limits

A mode switch assumes a clear initial eye. The distance check excludes dynamic actors and the vehicle itself. The recorded poses do not supply wheel suspension or steering. These headless checks do not qualify live frame pacing, native riding or human driving.
