---
type: Module
title: Paris sound captions
description: Show a bearing and range for nearby footsteps and road impacts on shared browser visits.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/sound-cues.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, accessibility, audio]
generated: { by: "OpenAI/Codex", at: "2026-12-19T01:47:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Let a visitor locate a nearby player or a road contact with the sound off.

# Concepts

The viewer looks down negative Z at zero yaw. Add yaw to the source bearing measured clockwise from negative Z. Round to one of eight sectors. Use full 3D range and omit the bearing within half a metre horizontally.

# Architecture

The route feeds the same accepted [road onsets](paris-road-web-audio.md) and nearby player stride crossings to a single status element above the canvas. The checkbox starts enabled. Neither an audio context nor a running render loop is required.

The [municipal view](paris-city-live.md) also uses these
footstep captions. A fixed overlay avoids moving the canvas
when a cue appears or changes length. The checkbox controls
nearby captions independently of the local stride indicator.
The city client does not yet subscribe to impact captions.

# Interfaces

Give soundCues the status element, checkbox and visit abort signal. Call show with the impact flag, world point in metres, eye vector and yaw in radians. Call clear on disconnect, visibility changes and graphics loss.

# Invariants

A new impact immediately replaces any caption and holds priority for 1.8 seconds. Suppress further steps for 500 ms after showing a step. Each accepted step expires after 1.1 seconds. Keep one timer and no queue. Unchecking the control or aborting clears the caption.

# Knowledge

Sample the direction when the event arrives. Pitch does not affect the bearing. Distance is a rounded geometric range independent of door transmission.

# Reuse

Run `node worlds/ville-paris/visit/route/check-sound-cues.mjs` for direction, timing and lifecycle checks. The [road test](../oracles/pedestrian-impact.md#web-audio) also sends a real SDK packet to the caption before constructing the audio graph.

# Limits

Only one event is visible at a time. The range and sector describe the onset and do not follow later turns. These captions cover nearby player steps and vehicle contacts on the browser route. The [native HUD](paris-native-contacts.md) uses the same sectors and hold times.
