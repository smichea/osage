---
type: Module
title: Cygnes live browser walk
description: Drive a local Paris visit through the web worker and check page movement against server steps.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/cygnes-browser.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, walking, browser]
generated: { by: "OpenAI/Codex", at: "2026-12-16T23:57:20Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Exercise the [island link](grenelle-cygnes-access.md) through the visit worker on a running regional clock.

# Concepts

The worker owns the connection and prediction. A page replica observes the public pose. Frame callbacks read displayed feet and advance the follow camera.

# Architecture

The runner builds both entries with Vite and serves the route and contact objects locally. The page grants the controlled guest to the worker, steers by displayed position and pauses at each target. The frame checker joins received poses to the server trace.

# Interfaces

See the [live worker trial](../oracles/grenelle-route-geometry.md#live-worker-trial-2026-12-17) for commands, receipt fields and limits.

# Invariants

Check content hashes, assigned actor, sequence continuity, public pose coordinates and both landing heights. Keep the network isolated and start each run with a fresh profile.

# Knowledge

Use the [delayed replay](../algorithms/cygnes-uphill.md) for controlled same-sequence comparisons. Live samples can have different ages.

# Reuse

The follow camera and worker are shared with the visit. The five targets and landing checks assume this route.

# Limits

No scene drawing, keyboard input, competing visitors or external transport. The page uses a scripted turn. The [queue pacing trial](../oracles/grenelle-route-geometry.md#worker-queue-pacing-2026-12-17) compares ordinary and deferred worker deadlines with the same server admission hints.
