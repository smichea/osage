---
type: Module
title: Native Grenelle vehicle observer
description: Bind a read-only native camera to a verified regional vehicle and sweep the eye through the placed street.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/native/src/ride/observation.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, camera, collision, vehicle]
generated: { by: "OpenAI/Codex", at: "2026-12-16T15:53:12Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Follow the same region-owned vehicle as the [browser observer](paris-road-view.md) while preserving the native spectator’s position and keeping the camera clear of the street.

# Concepts

The local manifest binds the street GLB and the vehicle recipe by SHA-256. The regional World supplies the digest of that manifest. RoadVehicle identifies the authored car and Transform supplies the body centre and orientation. The camera can start once all three match and the street is ready.

# Architecture

The network thread requests the observer role and disables the stride timer and outbound queue. The replica pins a vehicle entity and checks the world digest even when the car arrives first. RideRig smooths the body pose at 24 per second. It places the eye 78 cm above the centre or extends a 5.4 m arm with 1.55 m of lift, damped at 12 per second. The [native walking camera](paris-native-camera.md) supplies the sphere casts. The resulting eye drives the camera and sound. Captions use the view direction. Only the trailing mode draws the procedural proxy.

# Interfaces

Use `paris ws://127.0.0.1:7878 --street DIR --ride STORE/manifests/HASH.json`. Add `--follow` for the external view. The street directory must contain the matching route.glb and the normal walk.json and walk.bin. The mode draws the whole street so that a distant vehicle can leave the initial pedestrian block.

# Invariants

The observer never controls a pedestrian or the vehicle. A missing section, vehicle departure or disconnect clears the view. A non-finite centre or invalid quaternion resets the rig. The vehicle has local +Z forward. The camera looks along local −Z.

# Knowledge

The 2026-12-16 headless run used the observation module as a standalone Rust test target. It replayed 10,296 poses across two surfaces, two modes and three sources. Maximum native-to-browser eye differences were 0.063 mm for solver poses, 0.016 mm for public SDK poses and 0.022 mm for spatial poses. The direction vectors agreed to within 0.0001 in Euclidean distance. This establishes agreement between the implementations on those traces.

## Retrospective comparison, 2026-12-16

This review followed implementation. The [Godot SpringArm3D tutorial](https://docs.godotengine.org/en/stable/tutorials/3d/spring_arm.html) describes a camera pyramid representing the near plane and a sphere as a sliding alternative. A centre ray can miss an edge that crosses a near corner. The pyramid fits the optics more tightly. Osage uses the same 20 cm ball at every rotation and reduces the near distance for wide views. It can therefore shorten the arm unnecessarily in a narrow gap. [Rapier shape casts](https://rapier.rs/docs/user_guides/javascript/scene_queries/) provide a common primitive for the two clients. The [Godot interpolation guide](https://docs.godotengine.org/en/stable/tutorials/math/interpolation.html) describes exponential smoothing with elapsed time, also used here.

The candidate improvement over an arm-only sweep is a second constraint on the chord between displayed eyes. When the vehicle crosses a thin wall in one update, a valid endpoint on the far side still leaves a path through the wall. The [browser wall test](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-road-view.mjs) disables only the chord constraint for a control. Both runs begin at z = −2.799 m. A 5 m pose correction over 500 ms moves the arm-only eye to −10.381 m across the wall at −3 m. The constrained eye stays at −2.799 m. This costs five sweep calls over the two draws instead of four and leaves the blocked eye behind its anchor. Elapsed query time was not measured. A comparison against Godot would need identical optics, triangle scenes, turns and pose timing, measuring corner penetration, obstructed frames, tracking error and query cost. No such engine benchmark has been run.

# Reuse

Export both deck runs from [the regional trial](../oracles/grenelle-road-braking.md#the-complete-drive-on-the-regional-state-stream) and replay the recorded poses through the SDK replica and native rig.

```sh
node worlds/ville-paris/visit/route/check-road-view.mjs "$OUT" "$OUT/camera"
OSAGE_RIDE_REPLAY="$OUT/camera" cargo test --release -p osage-paris-native --bin paris compare_browser_crossings -- --ignored --nocapture
```

# Limits

The headless replay uses transformed static GLB triangles. It does not exercise a live window, network timing, dynamic obstacles or the cost of drawing the full street. The simplified body shows neither steering nor suspension. A clear first eye is assumed.
