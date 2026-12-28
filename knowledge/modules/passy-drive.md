---
type: Module
title: Passy regional crossing
description: Publish the crossing gate with one or eight regional cars.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_visit.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, roads, traffic, replication]
generated: { by: "OpenAI/Codex", at: "2026-12-20T00:28:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Drive both [pedestrian signals](../algorithms/passy-signals.md)
from a regional queue and the walkers it yields to.

# Concepts

The [crossing gate](../algorithms/road-patrol-crossing.md) decides
permission on every 60 Hz substep. Keep changes reliable so that a
parked car can continue reporting them without a new pose.

# Architecture

The visit loader verifies the combined S6 manifest and its objects.
Append a 20 cm radius patrol between crossing targets 3 and 4 to
the in-memory grid header. Use the existing vehicle identity on
the avenue triangles. The fixed walk owns the [queue](paris-road-queue.md).
After crossing arbitration copy each chassis pose and sound.
Set the lead’s discrete component only on first observation or change.
The front target 22 m beyond the stop line lets the car park on
the straight after clearing the protected area. In convoy mode use
58 m and seed eight cars at 6.5 m intervals. The right of travel
points from the road centre toward the lane. Both modes use the
same protected area and 480 steps of vehicle red. Vehicle green
lasts 120 steps for one car and 960 for eight.

# Interfaces

The [encounter trial](../oracles/paris-city-passy.md#moving-encounter)
starts with the downstream offer closed. The queue clock keeps
running. Once a controlled walker ends a walking substep within
1 m of the bridge-side kerb and within 0.5 m of street elevation,
enable the offer for subsequent steps. This scans players during
walking phases until the first match. The existing occupancy and
signal conditions still apply. Patrols cannot trigger the trial.

Choose --visit-passy-crossing, --visit-passy-convoy or --visit-passy-encounter
together with --visit-fixed-walk and the pinned manifest. All exclude the bridge
drive and its impact trial. The browser reads paris.passy_signal/1
on the lead car. PassySignal.walk grants entry and step records the
first solver step of the decision. Retain the last decision across
weather changes. On loss of the car or session, restore stop.

On manifest-backed visits the server samples [regional wetness](../algorithms/paris-weather.md)
before the two 60 Hz substeps. Each chassis uses the same water
fraction for its contact limits and the RoadSound wet flag. The
pinned dry material is the base asphalt. A visit without weather
keys retains its fixed surface. The [encounter test](../oracles/paris-city-passy.md#regional-grip)
checks the full shower including drying.

RoadSound field 6 carries the positive bounded brake command
from the same integration step as the published speed. The
[rear lights](../algorithms/passy-brake-lights.md) distinguish
explicit false from an absent field. This volatile control has
no effect on the reliable crossing permission.

# Invariants

Check the visit digest and vehicle key before forwarding permission.
Require a pose. A fault in the queue closes new pedestrian entries.

# Knowledge

The [live comparison](../oracles/grenelle-route-geometry.md#live-passy-crossing)
checks arrivals, parking, the rendered page and a disconnected gateway.
The [convoy display](../algorithms/passy-convoy.md) packs the followers
by part. The [mapped comparison](../oracles/grenelle-route-geometry.md#passy-convoy)
checks two cycles of the full queue.

# Reuse

Revalidate lane width, available downstream length, crossings and
wheel support before changing the pinned route. Keep the queue on
the patrol clock.

# Limits

The vehicles cross once. The signal continues cycling after parking.
In the spatial pilot only the autonomous lead uses global vehicle
reach. Its server-side queue slot determines this choice. The
seven followers remain nearby. The entire lead pose and sound
stream travel with the public signal, including when a viewer
is far from the junction. This extra per-receiver cost needs a
different design for many junctions. The [signal freshness check](../oracles/grenelle-route-geometry.md#passy-clearance-and-stalled-input)
requires a recent motor sample from the same vehicle, even when parked. The test uses loopback
WebSocket. Controlled walkers share the gate. A refused entry consumes the
numbered input and acknowledges the unchanged position. Walkers
already inside can continue through a signal change.
