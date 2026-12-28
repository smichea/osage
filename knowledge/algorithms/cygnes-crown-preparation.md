---
type: Algorithm
title: Cygnes crown preparation
description: Prepare tree views for the upstream bank or on selector intent and consume their transferred pixels once.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/cygnes-cards.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, vegetation]
sources:
  - id: worker
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/walk-thread.js
    title: Osage Paris worker lifecycle
generated: { by: "OpenAI/Codex", at: "2026-12-21T22:29:55Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Generating [tree views](cygnes-cards.md) blocks the first low sun activation. The upstream bank also needs these images in other weather. Visits without this planting can defer preparation until the visitor uses the selector. The optional [distant bridge trees](grenelle-bridge-trees.md) also request preparation at load for daylight.

# Idea

Use the time between focus or pointer entry and choosing the lighting condition to generate the views in a disposable module worker[^worker].

# Method

On the [planted bank](eiffel-bank-trees.md), start preparation at visual installation for non-solar openings. Other visits start on selector intent. Run at most one job per model. The page copies packed positions, colours and indices before transferring their buffers. The [worker](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/cygnes-card-worker.js) receives these arrays and vertical bounds. The [shared rasterizer](https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/directional-atlas.mjs) returns the three view descriptions and one RGBA array. Handling each scan row once outside the pixel loop and accessing packed triples directly keeps the synchronous path and worker comparable.

Terminate the worker on receipt. A planted visit consumes the result immediately, installs the static mesh and invalidates the river reflection. Other visits store the result until teardown or solar activation. If the choice arrives too early, stop the worker and generate synchronously. If the worker is unavailable or fails, schedule a fallback for the planted visit and suppress it after abort or earlier installation. Create the Three.js texture in the page.

# Invariants

Retain the original GLB buffers. A completed transfer is consumed once. Focus after hover cannot start a second concurrent job. Aborting the visit removes the result and releases the worker. The render path never waits for a worker message.

# Cost

On the pinned model the private input copies take 683,676 bytes. The result holds 786,432 bytes plus the view metadata. A visit without planting can retain this result after an unused hover. An early selection can duplicate unfinished work.

# Failure modes

Direct sunset entry and quick selection still block. Competing work can delay preparation. The cache assumes an immutable model, and a selector interaction before the visual scene arrives does not start a job.

# Alternatives

Always generating at load avoids the focus requirement but consumes CPU on visits that stay in daylight. A second, delayed visible substitution risks changing silhouettes in the first frames.

# Oracle

The [activation trial](../oracles/grenelle-route-geometry.md#crown-activation-trial-2026-12-17) compares texture bytes, view bounds, first sunset frame and timings. The mock transfer check covers cancellation, failure and readiness independently. The [weather trial](../oracles/grenelle-route-geometry.md#upstream-weather) checks sharing after a real transfer.

# Reuse

Use this pattern when a control gives an early signal for a costly deterministic operation and a synchronous path already exists.

[^worker]: [Paris walking worker lifecycle](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/walk-thread.js).
