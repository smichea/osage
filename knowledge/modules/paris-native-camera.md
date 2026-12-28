---
type: Module
title: Native Paris walking camera
description: Sweep a first-person or damped trailing camera over the placed street triangles.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/walk/camera.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, camera, collision, walking]
generated: { by: "OpenAI/Codex", at: "2026-12-16T15:18:47Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Keep the native walking view clear of static street geometry during a turn or a correction of the displayed position.

# Concepts

The camera uses the same 20 cm sphere, 2.2 m trailing arm and 35 cm lift as the [browser view](grenelle-walk-camera.md). The near plane starts at 5 cm and shrinks for wide optics to keep its corners inside the sphere.

# Architecture

The [native street](paris-native.md) retains the bounds and original mesh of every placed piece. Reject pieces outside the box swept by the sphere. The first potential contact builds a Rapier triangle mesh in world coordinates from the original vertices and placement. Each piece caches this mesh independently of cuts made for lighting.

After walking, sample from the foot position plus eye height and the current prediction correction. In trailing mode, sweep the arm, damp towards the shortened target, and sweep the new arm again. In both modes sweep the chord from the last displayed position. Stop 1 mm before the first hit or choose a straight tangent if that ends closer. Lighting, the HUD and sound use the resulting view.

# Interfaces

Interactive walks use the first-person sweep by default. Pass `--follow` for the trailing view. Shots and films retain their prescribed poses. Rig accepts an eye, heading and pitch in radians, follow flag, seconds and a nearest-hit query.

# Invariants

Camera motion never writes to the walk grid, network input or feet. A new local actor discards history. The render transform changes only if the resulting pose changed. The collision mesh stays in its original placement when the renderer changes the visible block.

# Knowledge

Exponential damping uses a rate of 12 per second. Ordinary turns limit approach to 2.8 m/s. At running speed the bound increases to 1.25 times anchor travel, up to 5 m/s, so a sustained run cannot leave the view behind. Collision can shorten the arm sooner.

# Reuse

Run `cargo test --release -p osage-world-paris --lib walk::camera`. The [native vehicle observer](paris-native-ride.md) shares the sphere and swept segment checks. The [S6 geometry trial](../oracles/grenelle-route-geometry.md) feeds the same anchors to both camera implementations and checks the resulting eye paths against independent triangles.

# Limits

The initial eye must be clear. Static triangle lists include transparent material surfaces. Moving characters and a separately replicated door are outside this native street query. The headless trial checks the camera solver with the registered geometry. It does not time the live renderer or measure first-use mesh construction stalls.
