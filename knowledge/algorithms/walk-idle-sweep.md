---
type: Algorithm
title: Preparing a bounded camera sweep while idle
description: Prepare one projected camera movement on a private collision world and validate the result at the next draw.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/walk-idle-sweep.js
licence: MIT OR Apache-2.0
status: draft
tags: [walking, collision, browser, timing]
sources:
  - id: replay
    title: Charging the camera sweep to a district draw
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
generated: { by: "OpenAI/Codex", at: "2026-12-16T07:27:32Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A projected camera can still be several steps behind its current
admitted destination. The next collision sweep costs part of the
available render interval[^replay].

# Idea

Use an idle callback to prepare one more ordinary four-step
[catch-up draw](walk-catchup-view.md) to that destination or to a newly admitted endpoint.

# Method

In prefix mode, ask the opening path walker for one chunk of
up to four frozen inputs admitted by the last accepted pose.
Stop recursion when the path grows. Recheck the scene, draw
stamp and remaining budget before sweeping to the new endpoint.
Keep valid path progress even if the sweep has to wait for draw.

Retain the previous foot, stamp, destination and collision state.
Require an open panel, live grant and nonzero horizontal gap.
Run at most one speculative sweep per draw and require at least
6 ms of reported idle time. Seed a separate view from the drawn
foot. Positive elapsed time contributes at least one step. With
one correction step and two extra steps the limit of four binds
even at one microsecond. Use this shortest interval in the probe.

At the next draw require the same bound, predictor, grant, scene,
walker, panel identity, epoch, revision, foot and target. Require
a strictly advancing safe integer draw clock. Consume once and use
the actual stamp. On any miss use the regular synchronous draw.

For the independent `ack` experiment, call `extendOnPose` once
after reconciliation. Match the accepted pose by identity,
require the same frozen head, predictor, panel and active drain,
and check that the next command is admitted. Advance the path
walker by one command at most. Retain the last extended pose
to ignore duplicate notifications. Never move the camera here.

For `posted`, schedule once after notice acceptance with background
priority. Compute the endpoint from the notice clock alone,
capped at four additional commands. Before extending the private
path, check the scene, grant, predictor, drain, panel, admission
and built length again. Reject a job after the receipt has been
consumed. A browser without task scheduling uses the draw fallback.

The same module exposes a synchronous adapter for the separate
[direct path experiment](walk-kinematic-replay.md). Clear the
commit counter on reset and pass a batch only for open sweeps.
This variant neither posts tasks nor prepares the camera.

# Invariants

The camera capsule resets before each sweep. Only the dedicated
static camera world is eligible. The predictor and path builder
own independent collision worlds. The live opening state, visible
page and unchanged command head are checked again on use.

# Cost

One pending result and up to four speculative steps per request.
Prefix mode adds up to four path steps. A stale result can waste the sweep.

# Failure modes

A short or late callback cannot help. A different target point,
a partial inline budget, a return or a changed panel invalidates
the result. A reported idle interval does not guarantee completion.

# Alternatives

Build the admitted prefix during idle time without preparing a camera
result. Synchronous draws remain available independently.

# Oracle

Run `node worlds/ville-paris/visit/route/check-walk-drain-view.mjs`
and the [browser sweep](../oracles/passer-hair.md). Compare the next
draw and return, reject stale results and verify the projected pixels.

# Reuse

Only use with a scene token that changes whenever collision geometry
changes. The walker client gives its camera a separate static world
and uses the opening state as token. Enable `walk-sweep=idle` with
`walk-opening=frame` and `walk-path=prefix` or `walk-path=idle`.

[^replay]: [Paying for a projected camera sweep](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#paying-for-a-projected-camera-sweep).
