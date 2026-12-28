---
type: Module
title: Native Paris recovery camera
description: Keep a nearby recovering walker in view when a wall blocks the usual trailing arm.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/native/src/net/recovery.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, camera, collision, recovery]
generated: { by: "OpenAI/Codex", at: "2026-12-16T15:59:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Let a nearby player watch a passer rise without putting the camera in a wall or inheriting roll from a tumbling skeleton.

# Concepts

## Prior work and target, 2026-12-16

[Godot SpringArm3D](https://docs.godotengine.org/en/stable/tutorials/3d/spring_arm.html) contracts a camera arm using a shape representing the near plane or a chosen shape such as a sphere. It can leave little room for the subject when the anchor is near a wall. [Bevy StableInterpolate](https://docs.rs/bevy/latest/bevy/math/trait.StableInterpolate.html) describes exponential tracking with elapsed time. Smoothing alone cannot recover lost viewing distance. [Real-time Anticipation of Occlusions for Automated Camera Control in Toric Space](https://doi.org/10.1111/cgf.13949) studies visibility across possible viewpoints. A general visibility planner would require a wider evaluation than a single nearby actor and a static obstacle.

The strongest directly reproducible baseline here is the [native walking rig](paris-native-camera.md) with its sphere arm, damping and sweep between frames. Keep those checks and try alternate yaw angles before the first frame when the intended arm is too short. Use the same read-only pelvis samples, clock and surfaces for both paths. Target fewer rise frames with less than 1.5 m of viewing distance beside a wall, no change on an open road and a minimum 20 cm eye clearance along every segment. Count additional casts and report maximum movement per frame. This tests a local alternative to a fixed arm. It cannot establish superiority over a full camera planner.

# Architecture

Use the [replicated pelvis](paris-impact-replica.md) for a stable focus. Lift the focus 28 cm above the validated pelvis. When the initial 2.2 m arm falls short of 1.5 m, try a quarter turn on either side, then the opposite direction. Take the first acceptable distance or the longest available arm. Retain the selected rig and its sweep history throughout the rise and cooldown. Keep camera state separate from player motion.

# Interfaces

Build the interactive native client with `road-animation`. Press R to watch one recovery. R again or an arrow key cancels. Offline, film, shot and vehicle observer modes keep their own cameras.

The player reads the same SDK replica as the [physical walker](paris-physical-walker.md). Choose the nearest replicated remote walker with an eligible root within 12 m of the player’s feet, breaking ties by entity ID. Once pinned, the subject cannot be replaced. Losing the subject, leaving the radius or ending cooldown restores walking. Sound and captions follow the displayed camera.

# Invariants

Only the server declares the recovery phase. A camera never writes a root pose, changes interest membership or submits vehicle input.

# Knowledge

On 2026-12-16 the regional crossing supplied 75 consecutive rise and cooldown samples at 30 Hz. The camera test used the same initial heading on both paths. This is one deterministic trace, with a second run over the same poses beside a synthetic wall.

| Scene | Frames under 1.5 m, fixed / selected | Sphere casts, fixed / selected | Selected minimum clearance | Selected maximum step |
| --- | --- | --- | --- | --- |
| Open road | 0 / 0 | 223 / 223 | 1.326 m | 41.28 mm |
| Wall | 75 / 0 | 223 / 224 | 0.767 m | 41.28 mm |

The [solid wall visit](../oracles/pedestrian-impact.md#solid-wall-and-patrol-return)
uses the same two rigs with initial heading π/2 and the actual inside
face at X = 1.5 m. Across 75 frames the short counts were 75 and zero.
The selected arm took 224 casts against 223, cleared both planes by
at least 0.778 m and stepped at most 41.28 mm.

The open-road eyes matched exactly. The wall case needed one additional cast on entry. The test measures query count, with no timing result. The first clear arm can be chosen before displaying the first frame. Switching sides during the rise could cross the subject or introduce a discontinuity.

# Reuse

The [regional driver test](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/impact_replica.rs) captures validated poses during a crossing. Replay them with the same floor and clock on both rigs, then add a plane 75 cm beyond the largest Z coordinate of the focus. The floor and wall bound convex half-spaces, so testing both endpoints proves clearance along each segment. The plane affects only the camera replay.

```sh
cargo test --release -p osage-paris-server --features road-animation --test impact_replica visit_driver_transfers_and_returns -- --ignored --nocapture
cargo test --release -p osage-paris-native --features road-animation --bin paris net::recovery
```

# Limits

This test covers the displayed recovery sequence. Switching from the player view and returning to it are cuts. Distance from the focus is a framing proxy. It does not measure silhouette visibility or prove that dynamic obstacles stay clear.
