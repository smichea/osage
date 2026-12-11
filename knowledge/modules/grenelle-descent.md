---
type: Module
title: Grenelle browser descent
description: Replay a Ville-Paris capsule trajectory on the hosted collision mesh using the native Rust solver compiled for WebAssembly.
resource: https://github.com/smichea/osage/tree/main/worlds/ville-paris/descent
licence: MIT OR Apache-2.0
status: draft
tags: [paris, browser, replay, physics, webassembly]
generated: { by: "OpenAI/Codex", at: "2026-12-11T06:14:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Give the static Paris visit a playable descent over the bridge and roof. Native and browser replays begin with the same foot coordinates, velocity, clock, fixed triangles and camera keys.

# Concepts

The named route specifies the initial capsule state in scene metres. The solver reports the first surface and its world-space contact point. The camera interpolates successive eye and aim keys at the simulation tick.

# Architecture

The cooker adds an optional immutable replay to the visit manifest. The browser verifies the replay, contact and GLB digests, copies the contact bytes into a private WebAssembly instance and renders the complete GLB in three.js by default. With a visual page index, the reader checks its source digest, displays the coarse district and replaces each selected tile when its verified fine geometry is ready. The optional WebGPU view submits eligible static meshes with indirect commands and retains direct rendering for instanced, skinned and grouped geometry. A missing adapter selects WebGL2. On device loss the existing simulation continues on a WebGL2 canvas. Each selected route creates a fresh instance of the Rust simulation over the resident meshes. The Wasm module retains its decoded meshes between routes. [Physics engine](/modules/osage-dynamics.md) · [City experiment](/modules/ville-paris.md)

# Interfaces

Use the visit cooker's `--descent-replay` option with a native version 1 replay. The walking page links to the descent when the manifest includes that file. The direct page is `/descent.html?manifest=<encoded manifest URL>`. Add `renderer=webgpu` to trial indirect draws, or `renderer=webgpu-direct` for the same-backend direct control. [Wasm boundary](https://github.com/smichea/osage/blob/main/worlds/ville-paris/descent/src/web.rs) · [Browser playback](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/descent.js)

# Invariants

Each tick is a full solver step. The browser samples the pose and contact after stepping, and uses the same surface order as the decoded contact file. A slow presentation frame can cover several simulation ticks. Selecting a route resets its clock, contact and body.

# Knowledge

The shared shape has a 0.28 m capsule radius, 0.60 m straight half-length and 75 kg mass. Both clients place its centre 0.88 m above the starting foot. The normal physical walk uses a separate character controller. [Shared capsule](https://github.com/smichea/osage/blob/main/worlds/ville-paris/descent/src/lib.rs)

# Reuse

Build the crate for `wasm32-unknown-unknown` in release mode and serve its Wasm file with the page. The content store may have its own origin with the visit host's read policy. [Build and reproduction](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/s1-local.md)

# Limits

This path supports a capsule and fixed terrain. Collision geometry must fit in browser memory. The resident path also loads the complete GLB. The paged path retains the coarse scene and selected detailed tiles. Moving supports, articulated actors, paged physics and browser WebGPU each need their own integration and evidence.
