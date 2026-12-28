---
type: Module
title: Paris pedestrian recovery
description: Transfer a resting pedestrian to a reserved walking position and retain the road vehicle through cooldown.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact/recovery.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, physics, traffic, contact]
generated: { by: "OpenAI/Codex", at: "2026-12-16T21:34:57Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Let the city human or the mechanical quadruped stand up after a fall on a level road and return its vehicle to the driving simulation.

# Concepts

Recovery starts with the final solved pose, then plays a face-up or face-down rise. A Landing records the chosen foot position, radius, profile heading and clip.

# Architecture

The [impact scene](paris-road-impact.md) checks every native substep for support and quiet motion. The world validates a walking position and supplies an occupancy reservation callback. On success the scene removes the actor bodies, restores the vehicle integration settings and passes the car and generated poses to Recovery.

With road-animation, the Paris server loads the optional KinemIQ clip
from the manifest beside the Quaternius assets. HumanMotion::set_recovery
prepares the [entry search](../algorithms/recovery-entry.md) once and
shares it with every subsequent patrol impact. RoadImpact::set_recovery
also supports a single physical scene. Both types expose set_recoveries
for an ordered list of (GLB bytes, animation name) pairs. An invalid
item leaves the previous library intact. An empty list disables it.
Recovery::motion_choice reports the accepted zero-based track and
reflection flag or the deepest rejection gate when a procedural path
wins. MotionChoice::Blended also reports the last procedural tick
before blending. Recovery::matched includes both a direct selection
and a transition during the tuck. RoadTrial::matched_rises
counts accepted authored paths and last_motion reports the latest
successful transition. It stays empty before the first rise.
Clients consume the same 15 transforms in both cases.

The [tucked-foot reservation](../algorithms/grounded-rise.md) can shift
the first offered destination from the resting pelvis. Keep checking
the entire rise against obstacles before asking the patrol to reserve
a position. A rejected first choice can require a sliding transition
to a different place. Floor height alone gives no evidence of forces
under the hands or feet.

After cooldown PatrolRecovery::resume clears the previous gait and
activates a [bounded restart](../algorithms/patrol-restart.md) along
the reserved return path.

# Interfaces

Recovery defaults to the human Landing. For the nine-part
[side-impact machine](../algorithms/quadruped-rise.md), call
RoadImpact::try_right_machine and reserve the supplied frames
through cooldown. Recovery<Stance> uses the same step, parts
and finish operations and returns the centre and yaw of the
standing footprint. A rejected path keeps the contact scene.
After cooldown Stance::try_stride checks the next [crawl cycle](../algorithms/quadruped-stride.md) against the vehicle and the street before asking the host to reserve it.
When either direction is acceptable, Stance::try_departure ranks
both by the number of clear cycles against the current and
[predicted chassis](../algorithms/recovery-chassis-forecast.md).
Supply the car at the start of the tick to Crawl::step.
A human rise rejected by the forecast reports MotionChoice::Chassis.
The host must still protect the reservation if traffic changes.
The host specifies the preview length and preferred direction.
Stride::into_crawl keeps an exit available and requests a new
reservation at each last touchdown. The host steps the vehicle
separately. Crawl::stopped supplies a stance for restarting.

Before driving, RoadVehicle::with_wall adds a fixed axis-aligned box to the solver. Supply opposite minimum and maximum corners in metres. Only the road can support a tyre or count towards quiet rest. Keep the corresponding walking cells and camera geometry aligned with the box. The regional test installs this geometry explicitly. The regional loader also registers each numbered building and the optional [island arch](cygnes-arch.md) through RoadVehicle::with_building. Its fixed triangle mesh preserves openings and participates in the same recovery queries. The spawn check rejects intersections with the shell. A hull completely inside a closed shell can still pass that check.

Call RoadImpact::rested at the end of a public tick. RoadImpact::try_recover consumes the scene and returns it intact on refusal. On success read landing and parts, then call step at 60 Hz with the driver input. The animated flag indicates completion of the rise. The can_reactivate flag allows finish to return the car and landing after the cooldown. Calling finish early returns the recovery unchanged.

# Invariants

The transition preserves vehicle time and every actor pose in frame zero. No new impact can take ownership of the car during recovery. The caller must keep the reserved place clear until completion.

# Knowledge

[Grounded rise](../algorithms/grounded-rise.md) describes the clip and placement checks.

# Reuse

The [recovery trials](../oracles/pedestrian-impact.md#grounded-recovery) exercise the named 15-part human on a synthetic road.

# Limits

For humans the destination capsule check covers the current collision scene. Before reservation the scene checks 15 parts through 120 intervals against registered fixed walls. For multiple walls or a single mesh, [whole rise bounds](../algorithms/grounded-rise.md#whole-rise-bounds-for-mapped-buildings) exclude distant buildings first. For an identity mesh the [triangle hierarchy](../algorithms/grounded-rise.md#triangle-bounds-inside-an-opening) can exclude a gap even when the mesh bounds span it. Any remaining wall uses the original interval queries. A failed or unsupported cast rejects that candidate. The check assumes linear centre motion and shortest-arc rotation between consecutive solver-rate poses. The caller must account for other walkers and future traffic. The clips assume a level surface. They do not sweep every limb against changing scenery. Rejoining an active network patrol is a separate step.

## Building collision comparison plan, 2026-12-16

Before D-288 the regional vehicle had a road mesh and optional authored
cuboids. An enclosing cuboid or convex hull would close cutouts in the
[visit collision nodes](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/pack_contact.py).
Use the same [Rapier 0.36.1 fixed triangle meshes](https://docs.rs/rapier3d/0.36.1/rapier3d/geometry/struct.ColliderBuilder.html#method.trimesh)
as the verified road, one per named building. Retain the AABB rejection
before [recovery sweeps](../algorithms/grounded-rise.md). Compare an open
passage against the same facade filled in. Require a loaded glancing
contact on a retained Grenelle building and no added contact or trajectory
change on the public dry and wet bridge traces. Verify the scene digest
before accepting buildings. Measure added collider and triangle counts.
The deck centreline alone does not reach these buildings.
